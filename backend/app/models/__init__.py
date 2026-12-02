# 모든 모델을 여기서 import 해야 Base.metadata 에 등록된다 (서버 시작 시 테이블 확인과 Alembic 자동 비교가 이 목록을 쓴다).
from app.models.approval_step import ApprovalStep
from app.models.audit_log import AuditLog
from app.models.attendance import Attendance
from app.models.client import Client
from app.models.company import Company, UserCompany
from app.models.client_device import ClientDevice
from app.models.contact import Contact, ContactFavorite
from app.models.mail_log import MailLog
from app.models.material import Material, MaterialMovement
from app.models.nfc_card import NfcCard
from app.models.document import DocumentIssue
from app.models.document_set import DocumentSet
from app.models.leave import LeaveAdjustment, LeaveRequest
from app.models.messenger import Conversation, ConversationMember, Message, MessageAttachment
from app.models.notice import Notice
from app.models.notification import Notification
from app.models.partner import PartnerAccount, ProjectPartnerShare
from app.models.payment import Payment
from app.models.device_token import DeviceToken
from app.models.payment_account import PaymentAccount, PaymentAccountDelegate
from app.models.recurring_payment import RecurringPayment, RecurringPaymentRun
from app.models.presence import MessengerFavorite, UserPresence
from app.models.project import Project
from app.models.project_bom import ProjectBomLine
from app.models.project_delivery import ProjectDelivery
from app.models.project_file import ProjectFile
from app.models.project_release import ProjectRelease, ProjectReleaseFile
from app.models.transaction_file import TransactionFile
from app.models.project_gerber import ProjectGerber
from app.models.project_document import ProjectDocument, ProjectDocumentImage, ProjectDocumentItem
from app.models.proposal import Proposal, ProposalAttachment
from app.models.project_note import ProjectDateNote
from app.models.project_progress import ProjectProgressStage, ProjectPurchaseStep
from app.models.sales_document import SalesDocument, SalesDocumentItem
from app.models.schedule import ScheduleDayColor, ScheduleEvent
from app.models.todo import TodoItem
from app.models.transaction import Transaction
from app.models.passkey import PasskeyCredential
from app.models.user import User

__all__ = [
    "User",
    "Company",
    "UserCompany",
    "PartnerAccount",
    "ProjectPartnerShare",
    "Notice",
    "Notification",
    "Attendance",
    "LeaveAdjustment",
    "LeaveRequest",
    "DocumentIssue",
    "Client",
    "ClientDevice",
    "Contact",
    "ContactFavorite",
    "Material",
    "MaterialMovement",
    "NfcCard",
    "Conversation",
    "ConversationMember",
    "Message",
    "MessageAttachment",
    "MessengerFavorite",
    "UserPresence",
    "Project",
    "ProjectDocument",
    "ProjectDocumentItem",
    "ProjectDocumentImage",
    "Proposal",
    "ProposalAttachment",
    "ProjectDateNote",
    "ProjectProgressStage",
    "ProjectPurchaseStep",
    "DocumentSet",
    "SalesDocument",
    "SalesDocumentItem",
    "Transaction",
    "Payment",
    "DeviceToken",
    "PaymentAccount",
    "PaymentAccountDelegate",
    "RecurringPayment",
    "RecurringPaymentRun",
    "ScheduleDayColor",
    "ScheduleEvent",
    "TodoItem",
]

# 감사 로그 자동 기록(flush 이벤트)을 등록한다. 모든 모델을 import 한 뒤에 불러야 한다.
import app.core.audit  # noqa: E402,F401
