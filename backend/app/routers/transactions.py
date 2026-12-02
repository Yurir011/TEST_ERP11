import os
from datetime import date

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import Response
from sqlalchemy.orm import Session, joinedload, object_session

from app.core.deps import require_menu_access
from app.database import get_db
from app.logging_config import get_logger
from app.models.client import Client
from app.models.project_document import ProjectDocType, ProjectDocument, ProjectDocumentStatus
from app.models.payment import Payment
from app.models.transaction import Transaction, TransactionType
from app.models.transaction_file import TransactionFile
from app.models.user import User, has_menu_permission
from app.schemas.transaction import (
    HometaxImportResult,
    HometaxPreviewOut,
    HometaxPreviewRow,
    TaxInvoiceCandidateOut,
    TransactionCreate,
    TransactionOut,
    TransactionPaymentOut,
    VatReportOut,
)
from app.services.hometax_apply import apply_plan, build_plan
from app.services.transaction_credit import credit_add, credit_remove
from app.services.hometax_import import HometaxParseError, parse_hometax_excel
from app.services.transaction_list_excel import generate_transaction_list_excel
from app.services.tax_invoice_ledger import invoice_amounts, is_sales_invoice
from app.services.transaction_query import build_transaction_query, monthly_sums
from app.core.company import company_info

router = APIRouter(prefix="/api/transactions", tags=["transactions"])
logger = get_logger("Transactions")
require_transactions_access = require_menu_access("transactions")


def _payment_history(tx: Transaction) -> list[TransactionPaymentOut]:
    """부분 수금/지급이 한 번이라도 있었던 건의 결제 내역. 전액을 채운 마지막 결제도 함께 보여준다."""
    db = object_session(tx)
    if db is None or not (tx.paid_amount or 0) > 0:
        return []
    rows = (
        db.query(Payment)
        .filter((Payment.partial_transaction_id == tx.id) | (Payment.id == tx.settled_payment_id))
        .order_by(Payment.payment_date, Payment.id)
        .all()
    )
    return [TransactionPaymentOut(id=p.id, payment_date=p.payment_date, amount=p.amount, method=p.method.value) for p in rows]


def _items_json(payload: TransactionCreate) -> list[dict] | None:
    """품목 내역을 저장 모양으로 바꾼다. 있으면 공급가액이 품목 합계(수량×단가)와 같아야 한다."""
    if not payload.items:
        return None
    total = sum(i.quantity * i.unit_price for i in payload.items)
    if total != payload.supply_amount:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"공급가액({payload.supply_amount:,})이 품목 합계({total:,})와 다릅니다.")
    return [i.model_dump() for i in payload.items]


def _to_out(tx: Transaction) -> TransactionOut:
    return TransactionOut(
        id=tx.id,
        type=tx.type,
        transaction_date=tx.transaction_date,
        client_id=tx.client_id,
        client_name=tx.client.name if tx.client else None,
        counterparty=tx.counterparty,
        item_name=tx.item_name,
        supply_amount=tx.supply_amount,
        vat_amount=tx.vat_amount,
        total_amount=tx.total_amount,
        items=tx.items or None,
        tax_invoice_no=tx.tax_invoice_no,
        memo=tx.memo,
        settled=tx.settled,
        settled_date=tx.settled_date,
        paid_amount=tx.paid_amount or 0,
        payment_history=_payment_history(tx),
        created_at=tx.created_at,
    )


@router.get("",response_model=list[TransactionOut])
def list_transactions(
    type_filter: TransactionType | None = Query(default=None, alias="type"),
    year: int | None = Query(default=None),
    month: int | None = Query(default=None),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    settled: bool | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_transactions_access),
):
    logger.debug(
        f"[Transactions] 목록 조회: type={type_filter}, year={year}, month={month}, "
        f"start_date={start_date}, end_date={end_date}, by={current_user.id}"
    )
    transactions = build_transaction_query(db, type_filter, year, month, start_date, end_date, settled).all()
    return [_to_out(t) for t in transactions]


@router.get("/export/excel")
def export_transactions_excel(
    type_filter: TransactionType | None = Query(default=None, alias="type"),
    year: int | None = Query(default=None),
    month: int | None = Query(default=None),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_transactions_access),
):
    transactions = build_transaction_query(db, type_filter, year, month, start_date, end_date).all()
    logger.debug(
        f"[Transactions] 목록 엑셀 내보내기: count={len(transactions)}, start_date={start_date}, "
        f"end_date={end_date}, by={current_user.id}"
    )
    excel_bytes = generate_transaction_list_excel(transactions)
    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@router.get("/report/vat", response_model=VatReportOut)
def get_vat_report(
    year: int = Query(default_factory=lambda: date.today().year),
    month: int = Query(default_factory=lambda: date.today().month),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_transactions_access),
):
    sales_supply, sales_vat = monthly_sums(db, TransactionType.sales, year, month)
    purchase_supply, purchase_vat = monthly_sums(db, TransactionType.purchase, year, month)

    logger.debug(f"[Transactions] 부가세 리포트: {year}-{month}, by={current_user.id}")
    return VatReportOut(
        year=year,
        month=month,
        sales_supply=sales_supply,
        sales_vat=sales_vat,
        purchase_supply=purchase_supply,
        purchase_vat=purchase_vat,
        payable_vat=sales_vat - purchase_vat,
    )


def _plan_from_upload(db: Session, file: UploadFile):
    raw = file.file.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="빈 파일입니다.")
    try:
        invoices = parse_hometax_excel(raw, file.filename or "")
    except HometaxParseError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    try:
        return build_plan(db, invoices)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/import-hometax/preview", response_model=HometaxPreviewOut)
def preview_hometax_import(
    file: UploadFile = File(...), db: Session = Depends(get_db), current_user: User = Depends(require_transactions_access)
):
    logger.debug(f"[Transactions] 홈택스 엑셀 미리보기: file={file.filename}, by={current_user.id}")
    plan = _plan_from_upload(db, file)
    rows = [
        HometaxPreviewRow(
            approval_no=p.approval_no,
            transaction_date=p.transaction_date,
            type=p.type,
            counterparty_name=p.counterparty_name,
            counterparty_reg_no=p.counterparty_reg_no,
            item_name=p.item_name,
            supply_amount=p.supply,
            vat_amount=p.vat,
            status=p.status,
            message=p.message,
            client_action=p.client_action,
        )
        for p in plan
    ]
    return HometaxPreviewOut(
        company_reg_no=company_info().reg_no,
        total=len(rows),
        new_count=sum(1 for r in rows if r.status == "new"),
        duplicate_count=sum(1 for r in rows if r.status == "duplicate"),
        error_count=sum(1 for r in rows if r.status == "error"),
        new_client_count=len({p.counterparty_reg_no for p in plan if p.status == "new" and p.client_action in ("create", "create_same")}),
        rows=rows,
    )


@router.post("/import-hometax", response_model=HometaxImportResult)
def import_hometax(
    file: UploadFile = File(...),
    create_clients: bool = Query(default=True),
    create_documents: bool = Query(default=True),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_transactions_access),
):
    logger.debug(f"[Transactions] 홈택스 엑셀 적용: file={file.filename}, create_clients={create_clients}, by={current_user.id}")
    plan = _plan_from_upload(db, file)
    # 세금계산서 문서는 세금계산서 메뉴 권한이 있는 사용자만 만든다 (없으면 매입매출만 입력).
    make_documents = create_documents and has_menu_permission(current_user, "tax_invoice")
    return HometaxImportResult(
        **apply_plan(db, plan, current_user.id, create_clients=create_clients, create_documents=make_documents)
    )


@router.get("/linkable-tax-invoices", response_model=list[TaxInvoiceCandidateOut])
def list_linkable_tax_invoices(
    q: str | None = Query(default=None), db: Session = Depends(get_db), current_user: User = Depends(require_transactions_access)
):
    """매입매출에 아직 연결되지 않은 세금계산서 문서 목록. 새 거래 등록 화면의 "세금계산서 불러오기"에서 쓴다."""
    query = (
        db.query(ProjectDocument)
        .options(joinedload(ProjectDocument.items), joinedload(ProjectDocument.other_client), joinedload(ProjectDocument.project))
        .filter(
            ProjectDocument.doc_type == ProjectDocType.tax_invoice,
            ProjectDocument.ledger_transaction_id.is_(None),
            ProjectDocument.status != ProjectDocumentStatus.rejected,
        )
    )
    if q:
        query = query.filter(ProjectDocument.client_name.ilike(f"%{q.strip()}%"))
    docs = query.order_by(ProjectDocument.issue_date.desc(), ProjectDocument.id.desc()).limit(100).all()
    out = []
    for d in docs:
        supply, vat = invoice_amounts(d)
        names = [i.content for i in d.items if i.content]
        client = d.effective_client
        out.append(
            TaxInvoiceCandidateOut(
                id=d.id,
                issue_date=d.issue_date,
                type=TransactionType.sales if is_sales_invoice(d) else TransactionType.purchase,
                client_id=client.id if client else None,
                client_name=d.client_name,
                item_name=(names[0] + (f" 외 {len(names) - 1}건" if len(names) > 1 else "")) if names else "세금계산서",
                supply_amount=supply,
                vat_amount=vat,
                tax_invoice_no=d.doc_no or d.approval_no or d.popbill_nts_confirm_num,
                status=d.status.value,
            )
        )
    logger.debug(f"[Transactions] 불러올 세금계산서 {len(out)}건 조회: q={q!r}, by={current_user.id}")
    return out


@router.get("/{tx_id}", response_model=TransactionOut)
def get_transaction(tx_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_transactions_access)):
    tx = db.query(Transaction).options(joinedload(Transaction.client)).filter(Transaction.id == tx_id).first()
    if tx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="거래 내역을 찾을 수 없습니다.")
    return _to_out(tx)


@router.post("", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
def create_transaction(
    payload: TransactionCreate, db: Session = Depends(get_db), current_user: User = Depends(require_transactions_access)
):
    if payload.client_id is not None:
        client = db.query(Client).filter(Client.id == payload.client_id).first()
        if client is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="존재하지 않는 거래처입니다.")

    doc = None
    if payload.tax_invoice_doc_id is not None:
        doc = db.query(ProjectDocument).filter(ProjectDocument.id == payload.tax_invoice_doc_id).first()
        if doc is None or doc.doc_type != ProjectDocType.tax_invoice:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="불러온 세금계산서를 찾을 수 없습니다.")
        if doc.ledger_transaction_id is not None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="이미 매입매출에 연결된 세금계산서입니다.")

    logger.debug(f"[Transactions] 등록: type={payload.type}, item={payload.item_name}, doc={payload.tax_invoice_doc_id}, by={current_user.id}")
    tx = Transaction(
        type=payload.type,
        transaction_date=payload.transaction_date,
        client_id=payload.client_id,
        counterparty=payload.counterparty,
        item_name=payload.item_name,
        supply_amount=payload.supply_amount,
        vat_amount=payload.vat_amount,
        total_amount=payload.supply_amount + payload.vat_amount,
        items=_items_json(payload),
        tax_invoice_no=payload.tax_invoice_no,
        memo=payload.memo,
        settled=payload.settled,
        settled_date=(payload.settled_date or date.today()) if payload.settled else None,
        created_by=current_user.id,
    )
    db.add(tx)
    db.flush()
    credit_add(db, tx)
    if doc is not None:
        db.flush()
        doc.ledger_transaction_id = tx.id
        logger.debug(f"[Transactions] 세금계산서 문서 연결: doc_id={doc.id}, tx_id={tx.id}")
    db.commit()
    db.refresh(tx)
    return _to_out(tx)


@router.put("/{tx_id}", response_model=TransactionOut)
def update_transaction(
    tx_id: int,
    payload: TransactionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_transactions_access),
):
    tx = db.query(Transaction).options(joinedload(Transaction.client)).filter(Transaction.id == tx_id).first()
    if tx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="거래 내역을 찾을 수 없습니다.")

    if payload.client_id is not None:
        client = db.query(Client).filter(Client.id == payload.client_id).first()
        if client is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="존재하지 않는 거래처입니다.")

    if (tx.paid_amount or 0) > payload.supply_amount + payload.vat_amount:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"이미 {tx.paid_amount:,}원이 부분 수금/지급되어 합계금액을 그보다 작게 바꿀 수 없습니다.",
        )
    credit_remove(db, tx)  # 수정 전 상태가 외상이었다면 거래처 잔액에 반영한 금액을 먼저 되돌린다.
    tx.type = payload.type
    tx.transaction_date = payload.transaction_date
    tx.client_id = payload.client_id
    tx.counterparty = payload.counterparty
    tx.item_name = payload.item_name
    tx.supply_amount = payload.supply_amount
    tx.vat_amount = payload.vat_amount
    tx.total_amount = payload.supply_amount + payload.vat_amount
    tx.items = _items_json(payload)
    tx.tax_invoice_no = payload.tax_invoice_no
    tx.memo = payload.memo
    if payload.settled:
        tx.settled = True
        tx.settled_date = payload.settled_date or tx.settled_date or date.today()
    else:
        tx.settled = False
        tx.settled_date = None
        tx.settled_payment_id = None
    credit_add(db, tx)
    db.commit()
    db.refresh(tx)
    logger.debug(f"[Transactions] 수정: id={tx_id}, by={current_user.id}")
    return _to_out(tx)


@router.delete("/{tx_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transaction(tx_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_transactions_access)):
    tx = db.query(Transaction).filter(Transaction.id == tx_id).first()
    if tx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="거래 내역을 찾을 수 없습니다.")
    # 이 건을 결제한 입출금(전액·부분)이 남아 있으면 지우지 않는다. 먼저 지우면 그 입출금이 연결 없는 잔액 정산으로 남아,
    # 나중에 입출금을 지울 때 거래처 잔액이 되살아나 실제보다 커진다. 입출금을 먼저 지우면 이 건은 외상으로 돌아온다.
    linked_payments = (
        db.query(Payment)
        .filter((Payment.partial_transaction_id == tx.id) | (Payment.id == tx.settled_payment_id))
        .count()
    )
    if linked_payments:
        logger.debug(f"[Transactions] 삭제 거절(연결된 입출금 {linked_payments}건): id={tx_id}, by={current_user.id}")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"이 거래를 결제한 입출금 내역 {linked_payments}건이 있어 삭제할 수 없습니다. 내용이 잘못되었다면 삭제 대신 수정으로 바로잡아주세요.",
        )
    if (tx.paid_amount or 0) > 0:  # 입출금 기록이 없어도 이미 받은(준) 금액이 있으면 삭제하지 않는다
        logger.debug(f"[Transactions] 삭제 거절(수금/지급액 {tx.paid_amount}원): id={tx_id}, by={current_user.id}")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"이미 {tx.paid_amount:,}원이 수금/지급된 거래라 삭제할 수 없습니다. 내용이 잘못되었다면 삭제 대신 수정으로 바로잡아주세요.",
        )
    credit_remove(db, tx)
    stored = [f.file_path for f in db.query(TransactionFile).filter(TransactionFile.transaction_id == tx_id)]
    db.delete(tx)
    db.commit()
    for path in stored:  # 붙여 둔 세금계산서 파일도 지운다 (실패해도 삭제는 끝난 상태)
        try:
            if os.path.isfile(path):
                os.remove(path)
        except OSError:
            logger.warning(f"[Transactions] 첨부 파일 삭제 실패: {path}")
    logger.debug(f"[Transactions] 삭제: id={tx_id}, files={len(stored)}, by={current_user.id}")
    return None
