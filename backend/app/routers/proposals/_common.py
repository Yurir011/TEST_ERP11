"""품의서 라우터가 함께 쓰는 공통 코드: 첨부 허용 형식, 조회 옵션, 문서 번호, 응답 변환, 결재 진행·삭제 결재 보조."""
import os
from datetime import date, datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session, joinedload, object_session

from app.core.company import scoped_company
from app.services.project_rounds import round_info
from app.logging_config import get_logger
from app.models.approval_step import ApprovalStep, ApprovalStepStatus, ApprovalTargetType
from app.models.payment import Payment, PaymentMethod
from app.models.proposal import DEPARTMENT_CODE, Proposal, ProposalStatus
from app.models.user import JobTitle, User
from app.schemas.proposal import ProposalAttachmentOut, ProposalOut, ProposalPaymentOut, ProposalStepOut
from app.services.approval_notice import create_decision_notification, create_request_notification
from app.services.purchase_ledger import payment_summary

PREFIX = "/api/proposals"

logger = get_logger("Proposals")

ALLOWED_ATTACHMENT_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain",
    "application/zip",
}


MAX_ATTACHMENT_SIZE = 15 * 1024 * 1024  # 15MB
MAX_ATTACHMENT_FILES = 7  # 품의서 한 건에 올릴 수 있는 첨부 "파일" 수 (링크는 세지 않는다)


_QUERY_OPTIONS = (
    joinedload(Proposal.creator),
    joinedload(Proposal.project),
    joinedload(Proposal.steps).joinedload(ApprovalStep.approver),
    joinedload(Proposal.attachments),
)


def next_proposal_no(db: Session, issue_date: date) -> str:
    """같은 날짜 기준으로 순번을 매겨 BS-품의-RND-YYMMDD-NN 형태로 반환한다.

    순번은 그 날짜에 이미 발급된 번호 중 가장 큰 순번 + 1 이다. (건수 + 1 로 하면 같은 날 품의서를 지운 뒤
    새로 쓸 때 이미 있는 번호와 겹쳐 저장이 실패한다.)"""
    # 회사 분리: 벤치소프트는 BS-, 에픽바이오는 E- 로 시작한다 (번호는 회사마다 따로 센다 — 조회가 회사별로 걸러진다)
    head = scoped_company(db).doc_prefix or "BS"
    prefix = f"{head}-품의-{DEPARTMENT_CODE}-{issue_date.strftime('%y%m%d')}-"
    used = [r[0] for r in db.query(Proposal.doc_no).filter(Proposal.doc_no.like(f"{prefix}%")).all()]
    last = max((int(n[len(prefix):]) for n in used if n[len(prefix):].isdigit()), default=0)
    doc_no = f"{prefix}{last + 1:02d}"
    logger.debug(f"[Proposals] 문서번호 채번: issue_date={issue_date}, doc_no={doc_no}")
    return doc_no


def _payment_out(p: Payment) -> ProposalPaymentOut:
    if p.method == PaymentMethod.bank_transfer:
        method, account = "deposit", p.bank_type
    elif p.method == PaymentMethod.corporate_card:
        method, account = "card", p.card_type
    else:
        method, account = p.method.value, None
    return ProposalPaymentOut(id=p.id, payment_date=p.payment_date, method=method, account=account, amount=p.amount)


def _project_round(session, p: Proposal) -> str | None:
    """지정한 프로젝트가 회차 묶음(2개 이상)에 속하면 그 회차 이름 (직접 지은 이름이 있으면 그것, 없으면 "N회차")."""
    proj = p.project
    if session is None or proj is None or proj.series_id is None:
        return None
    no, total = round_info(session, [proj]).get(proj.id, (None, 0))
    if no is None or total < 2:
        return None
    return (proj.round_label or "").strip() or f"{no}회차"


def _to_out(p: Proposal) -> ProposalOut:
    session = object_session(p)
    payable_total, payments = payment_summary(session, p) if session is not None else (None, [])
    return ProposalOut(
        id=p.id,
        doc_no=p.doc_no,
        kind=p.kind,
        title=p.title,
        topic=p.topic,
        content=p.content,
        vendor_name=p.vendor_name,
        project_id=p.project_id,
        project_name=p.project.name if p.project is not None else None,
        project_round=_project_round(session, p),
        amount=float(p.amount) if p.amount is not None else None,
        currency=p.currency,
        settle_amount=p.settle_amount,
        settle_rate=float(p.settle_rate) if p.settle_rate is not None else None,
        no_vat=bool(p.no_vat),
        vat_included=bool(p.vat_included),
        department_name=p.department_name,
        issue_date=p.issue_date,
        status=p.status,
        current_step=p.current_step,
        created_by=p.created_by,
        creator_name=p.creator.name,
        is_final_decision=p.is_final_decision,
        steps=[
            ProposalStepOut(
                step_order=s.step_order,
                title=s.title,
                approver_id=s.approver_id,
                approver_name=s.approver.name,
                status=s.status,
                decided_at=s.decided_at,
            )
            for s in p.steps
        ],
        attachments=[ProposalAttachmentOut.model_validate(a) for a in p.attachments],
        has_pdf=bool(p.file_path),
        reject_reason=p.reject_reason,
        delete_requested=bool(p.delete_requested),
        order_sent_at=p.order_sent_at,
        order_sent_by=p.order_sent_by,
        payment_method=p.payment_method,
        payment_card=p.payment_card,
        payment_bank=p.payment_bank,
        payable_total=payable_total,
        payments=[_payment_out(x) for x in payments],
        received_at=p.received_at,
        received_by=p.received_by,
        created_at=p.created_at,
    )


def _get_or_404(db: Session, proposal_id: int) -> Proposal:
    p = db.query(Proposal).options(*_QUERY_OPTIONS).filter(Proposal.id == proposal_id).first()
    if p is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="품의서를 찾을 수 없습니다.")
    return p


def _current_step(p: Proposal) -> ApprovalStep:
    return next(s for s in p.steps if s.step_order == p.current_step)


def _advance_self_approvals(db: Session, p: Proposal, current_user: User) -> None:
    """기안자 본인이 연속된 단계의 결재권자로도 지정된 경우, 그 단계들은 즉시 승인 처리한다.
    더 이상 자기결재로 진행할 수 없으면 그 단계의 결재권자에게 결재 요청 알림을 보낸다."""
    while p.status == ProposalStatus.pending:
        step = _current_step(p)
        if step.approver_id != current_user.id:
            create_request_notification(
                db,
                target_user_id=step.approver_id,
                requester_name=p.creator.name,
                doc_label=f"품의서({p.title})",
                link=f"/project-documents?tab=proposal&open={p.id}",
            )
            logger.debug(
                f"[Proposals] 결재 요청 알림 발송: proposal_id={p.id}, step={step.step_order}, approver_id={step.approver_id}"
            )
            break
        step.status = ApprovalStepStatus.approved
        step.decided_at = datetime.now(timezone.utc)
        logger.debug(f"[Proposals] 자기결재 처리(즉시 승인): id={p.id}, step={step.step_order}, by={current_user.id}")
        if step.step_order == len(p.steps):
            p.status = ProposalStatus.approved
            create_decision_notification(
                db,
                target_name=p.creator.name,
                target_user_id=p.created_by,
                doc_label=f"품의서({p.title})",
                approved=True,
                link=f"/project-documents?tab=proposal&open={p.id}",
            )
        else:
            p.current_step = step.step_order + 1


def _delete_label(p: Proposal) -> str:
    return f"품의서 삭제({p.title})"


def _delete_proposal_now(db: Session, p: Proposal) -> None:
    """품의서와 첨부파일, PDF를 실제로 지운다 (commit은 호출자가)."""
    for attachment in p.attachments:
        if attachment.file_path and os.path.exists(attachment.file_path):
            os.remove(attachment.file_path)
    if p.file_path and os.path.exists(p.file_path):
        os.remove(p.file_path)
    db.delete(p)
    logger.debug(f"[Proposals] 품의서 삭제 완료: id={p.id}")


def _restore_after_delete_rejected(p: Proposal) -> None:
    """삭제 결재가 반려되면 삭제 요청 전의 승인 상태(결재선 포함)로 되돌린다."""
    snap = p.delete_prev_steps or {}
    p.steps = [
        ApprovalStep(
            target_type=ApprovalTargetType.proposal,
            step_order=st["step_order"],
            title=JobTitle(st["title"]),
            approver_id=st["approver_id"],
            status=ApprovalStepStatus(st["status"]),
            decided_at=datetime.fromisoformat(st["decided_at"]) if st.get("decided_at") else None,
        )
        for st in snap.get("steps", [])
    ]
    p.status = ProposalStatus.approved
    p.current_step = snap.get("current_step", 1)
    p.is_final_decision = snap.get("is_final_decision", False)
    p.reject_reason = None
    p.delete_requested = False
    p.delete_prev_steps = None
