import { Check, Download, ExternalLink, Paperclip, Pencil, Printer, Link as LinkIcon, Trash2, Undo2, X } from "lucide-react";
import { useState, type ChangeEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ApprovalNote, ApprovalStampBox } from "../../components/approval/ApprovalStamps";
import { WITHDRAW_CONFIRM_MESSAGE, canWithdrawApproval } from "../../components/approval/withdraw";
import { useAuth } from "../../context/useAuth";
import { NumberInput } from "../../components/ui/NumberInput";
import { ApiError, apiDelete, apiPost, apiPut, apiUpload, downloadFile } from "../../lib/api";
import { openAttachment } from "../../lib/openAttachment";
import { canModifyProposalAttachment, hasMenuPermission, isAdminRole } from "../../lib/auth";
import { logDebug, logError } from "../../lib/logger";
import { ApproverPickerModal } from "../projectDocuments/ApproverPickerModal";
import { objectParticle } from "../../lib/korean";
import { formatCurrencyAmount, formatProposalAmount } from "./purchaseFlow";
import type { Proposal, ProposalAttachment } from "./types";
import { useDialog } from "../../components/ui/dialog/useDialog";

function docTitle(p: Proposal): string {
  return p.kind ? `${p.kind}품의서` : "품의서";
}

export function ProposalDetailModal({
  proposal,
  isBusy,
  onClose,
  onApprove,
  onReject,
  onDownload,
  onPrint,
  onAttachmentsChanged,
  onDeleted,
}: {
  proposal: Proposal;
  isBusy: boolean;
  onClose: () => void;
  onApprove: (proposal: Proposal) => void;
  onReject: (proposal: Proposal) => void;
  onDownload: (proposal: Proposal) => void;
  onPrint: (proposal: Proposal) => void;
  onAttachmentsChanged: (proposal: Proposal) => void;
  onDeleted: () => void; // 삭제되었거나 삭제 결재를 요청한 뒤 목록을 새로 고친다
}) {
  const { confirm, notify } = useDialog();
  const { user } = useAuth();
  const currentStep = proposal.steps.find((s) => s.step_order === proposal.current_step);
  const canDecide = proposal.status === "pending" && currentStep?.approver_id === user?.id;
  const canAddAttachments = !!user; // 올리기는 로그인한 직원 누구나
  const navigate = useNavigate();
  const isMine = proposal.created_by === user?.id;
  // 반려/승인된 품의서는 작성자가 수정할 수 있다 (승인된 품의서는 수정 후 결재를 다시 받아야 한다).
  const canEdit = isMine && proposal.status !== "pending" && !proposal.delete_requested;
  // 승인된 품의서는 삭제 결재를 거쳐야 삭제된다. 그 외에는 작성자가 바로 삭제할 수 있다.
  const canDelete = !proposal.delete_requested && (isMine || (proposal.status === "approved" && isAdminRole(user?.role)));
  // 결재 대기 중이고 아직 다른 결재자가 승인하지 않았으면 작성자가 회수할 수 있다 (삭제 결재도 회수하면 승인 상태로 돌아간다).
  const canWithdraw = canWithdrawApproval({ status: proposal.status, creatorId: proposal.created_by, userId: user?.id, steps: proposal.steps });
  const isWithdrawn = proposal.status === "withdrawn";
  const [showDeletePicker, setShowDeletePicker] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  function handleEdit() {
    logDebug("Proposals", `수정 진입: id=${proposal.id}, status=${proposal.status}`);
    navigate(`/proposals/new?edit=${proposal.id}`);
  }

  // 입출금 권한자는 승인된 품의서의 금액을 재결재 없이 바꿀 수 있다.
  // 외화(달러·엔) 건은 품의서 금액이 참고용이고, 장부(매입매출·입출금)에는 항상 원화 실결제 금액만 기재된다.
  const isForeign = !!proposal.currency && proposal.currency !== "KRW";
  const canEditAmount =
    proposal.status === "approved" &&
    !proposal.delete_requested &&
    (hasMenuPermission(user, "payments") || (isForeign && (isMine || isAdminRole(user?.role))));
  const [editingAmount, setEditingAmount] = useState(false);
  const [amountDraft, setAmountDraft] = useState("");
  const [settleDraft, setSettleDraft] = useState("");
  const [rateDraft, setRateDraft] = useState("");
  const [noVatDraft, setNoVatDraft] = useState(true);
  const [vatIncludedDraft, setVatIncludedDraft] = useState(false);

  function startEditAmount() {
    setAmountDraft(proposal.amount === null || proposal.amount === undefined ? "" : String(proposal.amount));
    setSettleDraft(proposal.settle_amount ? String(proposal.settle_amount) : "");
    setRateDraft(proposal.settle_rate ? String(proposal.settle_rate) : "");
    setNoVatDraft(proposal.settle_amount ? !!proposal.no_vat : true);
    setVatIncludedDraft(!!proposal.vat_included);
    setEditingAmount(true);
  }

  async function handleSaveAmount() {
    setActionError(null);
    const settle = Number(settleDraft.replace(/[^0-9]/g, ""));
    const rate = Number(rateDraft.replace(/,/g, ""));
    const withSettle = isForeign && !!proposal.order_sent_at && settle > 0;
    if (withSettle && !(rate > 0)) {
      setActionError("환율을 입력해 주세요.");
      return;
    }
    const message = isForeign
      ? `구매 금액(참고)을 ${proposal.currency} ${formatCurrencyAmount(Number(amountDraft), proposal.currency ?? "USD")}으로 변경할까요?${withSettle ? ` 실결제 ₩${settle.toLocaleString()}으로 장부(원화)도 함께 바뀝니다.` : " 원화 장부는 바뀌지 않습니다."}`
      : `금액을 ${Number(amountDraft).toLocaleString()}으로 변경할까요? 재결재 없이 바로 반영되고, 연결된 매입매출 내역도 함께 바뀝니다.`;
    if (!(await confirm(message, { okLabel: "변경" }))) return;
    setDeleteBusy(true);
    logDebug("Proposals", `금액 변경 요청: id=${proposal.id}, amount=${amountDraft}, settle=${withSettle ? settle : "-"}`);
    try {
      const body = withSettle
        ? { amount: Number(amountDraft), settle_amount: settle, settle_rate: rate, no_vat: noVatDraft }
        : { amount: Number(amountDraft), vat_included: vatIncludedDraft };
      const updated = await apiPut<Proposal>(`/api/proposals/${proposal.id}/amount`, body);
      logDebug("Proposals", `금액 변경 완료: id=${proposal.id}, amount=${updated.amount}`);
      setEditingAmount(false);
      onAttachmentsChanged(updated);
    } catch (err) {
      logError("Proposals", "금액 변경 실패", err);
      setActionError(err instanceof ApiError ? err.message : "금액 변경 중 오류가 발생했습니다.");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleWithdraw() {
    setActionError(null);
    if (!(await confirm(WITHDRAW_CONFIRM_MESSAGE, { okLabel: "회수" }))) return;
    setDeleteBusy(true);
    logDebug("Proposals", `회수 요청: id=${proposal.id}`);
    try {
      const updated = await apiPost<Proposal>(`/api/proposals/${proposal.id}/withdraw`);
      logDebug("Proposals", `회수 완료: id=${proposal.id}, status=${updated.status}`);
      onAttachmentsChanged(updated);
    } catch (err) {
      logError("Proposals", "회수 실패", err);
      setActionError(err instanceof ApiError ? err.message : "회수 중 오류가 발생했습니다.");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleDeleteClick() {
    setActionError(null);
    if (proposal.status === "approved") {
      if (!(await confirm("승인된 품의서는 결재를 거쳐야 삭제됩니다. 삭제 결재를 요청할까요?", { okLabel: "삭제 결재 요청" }))) return;
      setShowDeletePicker(true);
      return;
    }
    if (!(await confirm(isWithdrawn ? "회수한 품의서를 폐기(삭제)할까요?" : "이 품의서를 삭제할까요?", { okLabel: isWithdrawn ? "폐기" : "삭제", danger: true }))) return;
    setDeleteBusy(true);
    try {
      await apiDelete(`/api/proposals/${proposal.id}`);
      logDebug("Proposals", `삭제 완료: id=${proposal.id}`);
      onDeleted();
    } catch (err) {
      logError("Proposals", "삭제 실패", err);
      setActionError(err instanceof ApiError ? err.message : "삭제 중 오류가 발생했습니다.");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleRequestDelete(endTitle: string | null, approverIds: number[], isFinalDecision: boolean) {
    setDeleteBusy(true);
    try {
      await apiPost(`/api/proposals/${proposal.id}/request-delete`, {
        end_title: endTitle,
        approver_ids: approverIds,
        is_final_decision: isFinalDecision,
      });
      logDebug("Proposals", `삭제 결재 요청 성공: id=${proposal.id}`);
      setShowDeletePicker(false);
      notify(isFinalDecision ? "삭제되었습니다." : "삭제 결재 요청이 완료되었습니다. 최종 승인되면 삭제됩니다.");
      onDeleted();
    } catch (err) {
      logError("Proposals", "삭제 결재 요청 실패", err);
      setShowDeletePicker(false);
      setActionError(err instanceof ApiError ? err.message : "삭제 결재 요청 중 오류가 발생했습니다.");
    } finally {
      setDeleteBusy(false);
    }
  }

  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  async function handleAddFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setAttachmentError(null);
    setAttachmentBusy(true);
    try {
      const updated = await apiUpload<Proposal>(`/api/proposals/${proposal.id}/attachments/file`, file);
      onAttachmentsChanged(updated);
    } catch (err) {
      logError("Proposals", "첨부파일 업로드 실패", err);
      setAttachmentError(err instanceof ApiError ? err.message : "첨부파일 업로드 중 오류가 발생했습니다.");
    } finally {
      setAttachmentBusy(false);
    }
  }

  async function handleAddLink() {
    if (!linkUrl.trim()) return;
    setAttachmentError(null);
    setAttachmentBusy(true);
    try {
      const updated = await apiPost<Proposal>(`/api/proposals/${proposal.id}/attachments/link`, {
        url: linkUrl.trim(),
        label: linkLabel.trim() || undefined,
      });
      onAttachmentsChanged(updated);
      setLinkUrl("");
      setLinkLabel("");
    } catch (err) {
      logError("Proposals", "첨부링크 추가 실패", err);
      setAttachmentError(err instanceof ApiError ? err.message : "첨부링크 추가 중 오류가 발생했습니다.");
    } finally {
      setAttachmentBusy(false);
    }
  }

  async function handleDeleteAttachment(attachment: ProposalAttachment) {
    setAttachmentError(null);
    setAttachmentBusy(true);
    try {
      const updated = await apiDelete<Proposal>(`/api/proposals/${proposal.id}/attachments/${attachment.id}`);
      onAttachmentsChanged(updated);
    } catch (err) {
      logError("Proposals", "첨부 삭제 실패", err);
      setAttachmentError(err instanceof ApiError ? err.message : "첨부 삭제 중 오류가 발생했습니다.");
    } finally {
      setAttachmentBusy(false);
    }
  }

  function handleOpenAttachment(attachment: ProposalAttachment) {
    if (attachment.kind === "link" && attachment.url) {
      window.open(attachment.url, "_blank");
    } else {
      openAttachment(`/api/proposals/${proposal.id}/attachments/${attachment.id}/file`, attachment.label).catch((err) => {
        logError("Proposals", "첨부파일 열기 실패", err);
        setAttachmentError(err instanceof ApiError ? err.message : "파일을 열지 못했습니다.");
      });
    }
  }

  /** 열지 않고 항상 내려받아 저장한다 */
  function handleSaveAttachment(attachment: ProposalAttachment) {
    downloadFile(`/api/proposals/${proposal.id}/attachments/${attachment.id}/file`, attachment.label).catch((err) => {
      logError("Proposals", "첨부파일 저장 실패", err);
      setAttachmentError(err instanceof ApiError ? err.message : "파일을 저장하지 못했습니다.");
    });
  }

  const historyInput = {
    creatorName: proposal.creator_name,
    createdAt: proposal.created_at,
    summary: proposal.title,
    steps: proposal.steps,
    currentStep: proposal.current_step,
    status: proposal.status,
    finalDecision: proposal.is_final_decision,
    rejectReason: proposal.reject_reason,
    deleteRequested: proposal.delete_requested,
    // 전결은 결재 요청과 동시에 승인되므로 기안(요청) 시각을 전결일로 쓴다 (품의서에는 따로 승인 시각을 저장하지 않는다)
    decidedAt: proposal.created_at,
  };

  const TH = "w-20 border border-border bg-bg px-3 py-3.5 text-center align-middle text-xs font-semibold text-text-muted";
  const TD = "border border-border px-3 py-3.5 align-top [overflow-wrap:anywhere]";
  const hasDeal = !!(proposal.vendor_name || formatProposalAmount(proposal) || proposal.project_name);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 px-4">
      <div className="relative bg-surface rounded-2xl p-6 pb-10 w-full max-w-3xl max-h-[85vh] overflow-y-auto overflow-x-hidden">
        <button onClick={onClose} aria-label="닫기" className="absolute right-4 top-4 text-text-muted hover:text-text">
          <X size={20} />
        </button>

        {/* 인쇄된 품의서 모양: 왼쪽 위 문서번호·기안일자, 오른쪽 위 결재칸, 가운데 제목, 아래 항목 표 */}
        <div className="flex items-start justify-between gap-4 pr-8">
          <div className="text-xs leading-relaxed text-text-muted">
            <p>No. {proposal.doc_no}</p>
            <p>기안일자 {proposal.issue_date}</p>
          </div>
          <ApprovalStampBox {...historyInput} />
        </div>

        <h3 className="my-4 text-center text-xl font-extrabold tracking-[0.3em]">{docTitle(proposal)}</h3>

        <div className="mb-3 empty:hidden">
          <ApprovalNote {...historyInput} />
        </div>

        <table className="mb-12 w-full table-fixed border-collapse text-[13px] outline outline-1 -outline-offset-1 outline-[#b4b3b9]">
          {/* 열 폭을 고정해서 긴 글·주소가 표를 옆으로 늘리지 않고 칸 안에서 줄바꿈된다 */}
          <colgroup>
            <col className="w-20" />
            <col />
            <col className="w-24" />
            <col />
          </colgroup>
          <tbody>
            <tr>
              <th scope="row" className={`${TH} !border-[#b4b3b9]`}>제목</th>
              <td colSpan={3} className={`${TD} !border-[#b4b3b9]`}>{proposal.title}</td>
            </tr>
            <tr>
              <th scope="row" className={`${TH} ${hasDeal ? "" : "!border-b-[#b4b3b9]"}`}>기안자</th>
              <td className={`${TD} ${hasDeal ? "" : "!border-b-[#b4b3b9]"}`}>{proposal.creator_name}</td>
              <th scope="row" className={`${TH} ${hasDeal ? "" : "!border-b-[#b4b3b9]"}`}>기안부서</th>
              <td className={`${TD} ${hasDeal ? "" : "!border-b-[#b4b3b9]"}`}>{proposal.department_name}</td>
            </tr>
            {hasDeal && (
              <>
                <tr>
                  <th scope="row" className={TH}>프로젝트</th>
                  <td className={TD}>{proposal.project_name ? `${proposal.project_name}${proposal.project_round ? ` · ${proposal.project_round}` : ""}` : "일반"}</td>
                  <th scope="row" className={TH}>금액</th>
                  <td className={`${TD} font-bold tabular-nums`}>
                    {editingAmount ? (
                      <span className="flex flex-col gap-1.5 font-normal">
                        <label className="flex items-center justify-between gap-2 text-xs text-text-muted">
                          {isForeign ? `구매 금액 (${proposal.currency}, 참고)` : "금액"}
                          <span className="flex items-center gap-1.5">
                            <NumberInput
                            aria-label="품의서 금액 변경"
                            allowDecimal={isForeign && proposal.currency === "USD"}
                            maxDecimals={2}
                            value={amountDraft}
                            onChange={setAmountDraft}
                            className="w-32 rounded-lg border border-border bg-surface px-2 py-1 text-right text-xs font-bold tabular-nums text-text outline-none focus:border-primary"
                          />
                            <span className="w-9 shrink-0 text-xs text-text-muted">{isForeign ? proposal.currency : "원"}</span>
                          </span>
                        </label>
                        {!isForeign && (
                          <label className="flex items-center justify-end gap-1.5 text-xs text-text-muted">
                            <input type="checkbox" checked={vatIncludedDraft} onChange={(e) => setVatIncludedDraft(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
                            부가세 포함
                          </label>
                        )}
                        {isForeign && proposal.order_sent_at && (
                          <>
                            <label className="flex items-center justify-between gap-2 text-xs text-text-muted">
                              환율 (원)
                              <span className="flex items-center gap-1.5">
                            <NumberInput
                                aria-label="환율"
                                allowDecimal
                                maxDecimals={4}
                                value={rateDraft}
                                onChange={setRateDraft}
                                className="w-32 rounded-lg border border-border bg-surface px-2 py-1 text-right text-xs font-bold tabular-nums text-text outline-none focus:border-primary"
                              />
                            <span className="w-9 shrink-0 text-xs text-text-muted">원</span>
                          </span>
                            </label>
                            <label className="flex items-center justify-between gap-2 text-xs text-text-muted">
                              실결제 (원, 수수료포함)
                              <span className="flex items-center gap-1.5">
                            <NumberInput
                                aria-label="실결제 원화 금액"
                                value={settleDraft}
                                onChange={setSettleDraft}
                                className="w-32 rounded-lg border border-border bg-surface px-2 py-1 text-right text-xs font-bold tabular-nums text-text outline-none focus:border-primary"
                              />
                            <span className="w-9 shrink-0 text-xs text-text-muted">원</span>
                          </span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-text-muted">
                              <input type="checkbox" checked={noVatDraft} onChange={(e) => setNoVatDraft(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
                              부가세 없음 (해외결제)
                            </label>
                          </>
                        )}
                        <span className="flex justify-end gap-2">
                          <button onClick={() => setEditingAmount(false)} className="text-xs text-text-muted">취소</button>
                          <button onClick={handleSaveAmount} disabled={deleteBusy || amountDraft.trim() === ""} className="text-xs text-primary font-semibold disabled:opacity-50">저장</button>
                        </span>
                      </span>
                    ) : (
                      <span className="flex flex-col gap-0.5">
                        <span className="flex items-center gap-2">
                          {formatProposalAmount(proposal) ?? "-"}
                          {isForeign && <span className="text-[11px] font-normal text-text-muted">(참고)</span>}
                          {!isForeign && proposal.amount !== null && proposal.amount !== undefined && (
                            <span className="text-[11px] font-normal text-text-muted">({proposal.vat_included ? "부가세 포함" : "부가세 별도"})</span>
                          )}
                          {canEditAmount && (
                            <button onClick={startEditAmount} className="text-xs font-normal text-primary hover:underline">금액 변경</button>
                          )}
                        </span>
                        {isForeign && proposal.settle_amount ? (
                          <span className="text-xs font-normal text-text-muted">
                            실결제 <b className="text-text">₩{proposal.settle_amount.toLocaleString()}</b>
                            {proposal.settle_rate ? ` · 환율 ${proposal.settle_rate.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : ""} · {proposal.no_vat ? "부가세 없음" : "부가세 포함"}
                          </span>
                        ) : null}
                      </span>
                    )}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className={`${TH} !border-b-[#b4b3b9]`}>거래처</th>
                  <td colSpan={3} className={`${TD} !border-b-[#b4b3b9]`}>{proposal.vendor_name || "-"}</td>
                </tr>
              </>
            )}
            <tr>
              <th scope="row" className={`${TH} !border-t-[#b4b3b9] !border-b-[#b4b3b9]`}>내용</th>
              <td colSpan={3} className={`${TD} leading-relaxed !pb-14 !border-t-[#b4b3b9] !border-b-[#b4b3b9]`}>
                <p>
                  1. 아래와 같이 {proposal.topic}
                  {objectParticle(proposal.topic)} 진행하고자 하오니 검토하여 승인해 주십시오.
                </p>
                <p className="mt-1 whitespace-pre-line break-words [overflow-wrap:anywhere] text-text-muted">{proposal.content}</p>
              </td>
            </tr>
            <tr>
              <th scope="row" className={`${TH} !border-t-[#b4b3b9]`}>첨부</th>
              <td colSpan={3} className={`${TD} !border-t-[#b4b3b9]`}>
                {proposal.attachments.length === 0 && <p className="text-xs text-text-muted">첨부된 파일/링크가 없습니다.</p>}
                {proposal.attachments.length > 0 && (
                  <ul className="space-y-1">
                    {proposal.attachments.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2">
                        <button type="button" onClick={() => handleOpenAttachment(a)} className="flex min-w-0 items-center gap-2 text-left hover:text-primary">
                          {a.kind === "file" ? (
                            <Paperclip size={14} className="shrink-0 text-text-muted" />
                          ) : (
                            <LinkIcon size={14} className="shrink-0 text-text-muted" />
                          )}
                          <span className="truncate">{a.label}</span>
                          {a.kind === "link" && <ExternalLink size={11} className="shrink-0 text-text-muted" />}
                        </button>
                        <div className="ml-2 flex shrink-0 items-center gap-2">
                          {a.kind === "file" && (
                            <button type="button" onClick={() => handleSaveAttachment(a)} aria-label={`${a.label} 저장`} title="내 PC에 저장" className="text-text-muted hover:text-primary">
                              <Download size={14} />
                            </button>
                          )}
                          {canModifyProposalAttachment(user, a.created_by, proposal.created_by) && (
                            <button
                              type="button"
                              onClick={() => handleDeleteAttachment(a)}
                              disabled={attachmentBusy}
                              aria-label={`${a.label} 삭제`}
                              title="삭제"
                              className="text-text-muted hover:text-danger disabled:opacity-50"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {canAddAttachments && (
                  <div className="mt-2 space-y-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-primary hover:opacity-80">
                      <Paperclip size={13} />
                      파일 추가
                      <input type="file" onChange={handleAddFile} disabled={attachmentBusy} className="hidden" />
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                        placeholder="https://..."
                        className="flex-1 rounded-lg border border-border bg-bg px-3 py-1.5 text-xs outline-none focus:border-primary"
                      />
                      <input
                        value={linkLabel}
                        onChange={(e) => setLinkLabel(e.target.value)}
                        placeholder="설명 (선택)"
                        className="w-28 rounded-lg border border-border bg-bg px-3 py-1.5 text-xs outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        onClick={handleAddLink}
                        disabled={attachmentBusy}
                        className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs text-text-muted hover:bg-bg disabled:opacity-50"
                      >
                        추가
                      </button>
                    </div>
                    {attachmentError && <p className="text-xs text-danger">{attachmentError}</p>}
                  </div>
                )}
              </td>
            </tr>
          </tbody>
        </table>

        {proposal.delete_requested && (
          <p className="text-xs text-danger bg-danger/10 rounded-lg px-3 py-2 mb-4">
            이 품의서는 삭제 결재가 진행 중입니다. 최종 승인되면 삭제되고, 반려되면 기존 승인 상태로 유지됩니다.
          </p>
        )}
        {actionError && <p className="text-xs text-danger mb-3">{actionError}</p>}

        <div className="flex items-center gap-2 flex-wrap mt-4">
          {canEdit && (
            <button
              onClick={handleEdit}
              disabled={isBusy || deleteBusy}
              title={proposal.status === "approved" ? "수정하면 결재를 다시 받아야 합니다." : "수정한 뒤 결재를 다시 요청합니다."}
              className="flex items-center gap-1 text-xs text-text-muted border border-border rounded-lg px-3 py-1.5 hover:bg-bg disabled:opacity-50"
            >
              <Pencil size={14} />
              수정{proposal.status === "approved" ? " (재결재 필요)" : " 후 재요청"}
            </button>
          )}
          {canWithdraw && (
            <button
              onClick={handleWithdraw}
              disabled={isBusy || deleteBusy}
              title="결재 요청을 되돌립니다. 수정해서 다시 올리거나 폐기할 수 있습니다."
              className="flex items-center gap-1 text-xs text-text-muted border border-border rounded-lg px-3 py-1.5 hover:bg-bg disabled:opacity-50"
            >
              <Undo2 size={14} />
              회수
            </button>
          )}
          {canDelete && (
            <button
              onClick={handleDeleteClick}
              disabled={isBusy || deleteBusy}
              title={proposal.status === "approved" ? "삭제 결재 요청" : isWithdrawn ? "폐기" : "삭제"}
              className="flex items-center gap-1 text-xs text-danger border border-danger/30 rounded-lg px-3 py-1.5 hover:bg-danger/10 disabled:opacity-50"
            >
              <Trash2 size={14} />
              {proposal.status === "approved" ? "삭제 결재 요청" : isWithdrawn ? "폐기" : "삭제"}
            </button>
          )}
          {canDecide && (
            <>
              <button
                onClick={() => onApprove(proposal)}
                disabled={isBusy}
                className="flex items-center gap-1 text-xs text-success border border-success/30 rounded-lg px-3 py-1.5 hover:bg-success/10 disabled:opacity-50"
              >
                <Check size={14} />
                승인
              </button>
              <button
                onClick={() => onReject(proposal)}
                disabled={isBusy}
                className="flex items-center gap-1 text-xs text-danger border border-danger/30 rounded-lg px-3 py-1.5 hover:bg-danger/10 disabled:opacity-50"
              >
                <X size={14} />
                반려
              </button>
            </>
          )}
          {proposal.has_pdf && (
            <>
              <button
                onClick={() => onDownload(proposal)}
                disabled={isBusy}
                className="flex items-center gap-1 text-xs text-text-muted border border-border rounded-lg px-3 py-1.5 hover:bg-bg disabled:opacity-50"
              >
                <Download size={14} />
                저장
              </button>
              <button
                onClick={() => onPrint(proposal)}
                className="flex items-center gap-1 text-xs text-text-muted border border-border rounded-lg px-3 py-1.5 hover:bg-bg"
              >
                <Printer size={14} />
                출력
              </button>
            </>
          )}
        </div>
      </div>
      {showDeletePicker && (
        <ApproverPickerModal
          isSubmitting={deleteBusy}
          onConfirm={(endTitle, approverIds, isFinal) => handleRequestDelete(endTitle, approverIds, isFinal)}
          onCancel={() => setShowDeletePicker(false)}
        />
      )}
    </div>
  );
}
