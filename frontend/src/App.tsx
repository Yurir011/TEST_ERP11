import { Suspense, lazy, useEffect, type ComponentType, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import type { MenuPermissionKey } from "./lib/auth";
import { MobileHome } from "./features/mobile/MobileHome";
import { useMobilePush } from "./features/mobile/useMobilePush";
import { useUiThemeSync } from "./lib/uiTheme";
import { ProtectedRoute } from "./components/layout/ProtectedRoute";
import { TabShell } from "./components/layout/tabs/TabShell";
import { useAuth } from "./context/useAuth";
import { DashboardPage } from "./features/dashboard/DashboardPage";
import { SiteAdminDashboardPage } from "./features/dashboard/SiteAdminDashboardPage";
import { LoginPage } from "./features/auth/LoginPage";
import { ScheduleReminderPopup } from "./features/schedule/ScheduleReminderPopup";
import { FilePreviewHost } from "./components/ui/FilePreviewHost";
import { InvoiceRegisterHost } from "./features/projectDocuments/InvoiceRegisterHost";
import { useOpenConversationFromDesktop } from "./features/messenger/useOpenConversationFromDesktop";
import { useFileDrop } from "./lib/fileDrop";

// 화면별로 JS 를 나눠 첫 화면(로그인·대시보드)을 가볍게 한다. 나머지 화면은 처음 열 때 받아오고,
// 로그인 뒤 브라우저가 한가할 때 미리 받아 두어 메뉴를 옮길 때 기다리지 않게 한다.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;
const pageLoaders: (() => Promise<unknown>)[] = [];
function lazyPage<K extends string, C extends AnyComponent>(load: () => Promise<Record<K, C>>, name: K) {
  pageLoaders.push(load);
  return lazy(async () => ({ default: (await load())[name] }));
}
const MobileApprovalsPage = lazyPage(() => import("./features/mobile/MobileApprovalsPage"), "MobileApprovalsPage");
const MobileAttendancePage = lazyPage(() => import("./features/mobile/MobileAttendancePage"), "MobileAttendancePage");
const MobileClientsPage = lazyPage(() => import("./features/mobile/MobileClientsPage"), "MobileClientsPage");
const MobileContactsPage = lazyPage(() => import("./features/mobile/MobileContactsPage"), "MobileContactsPage");
const MobileMaterialsPage = lazyPage(() => import("./features/mobile/MobileMaterialsPage"), "MobileMaterialsPage");
const MobileMaterialDetailPage = lazyPage(() => import("./features/mobile/MobileMaterialDetailPage"), "MobileMaterialDetailPage");
const MobileMaterialFormPage = lazyPage(() => import("./features/mobile/MobileMaterialFormPage"), "MobileMaterialFormPage");
const MobileReceivePage = lazyPage(() => import("./features/mobile/MobileReceivePage"), "MobileReceivePage");
const MobileCardPage = lazyPage(() => import("./features/mobile/MobileCardPage"), "MobileCardPage");
const ContactsPage = lazyPage(() => import("./features/contacts/ContactsPage"), "ContactsPage");
const MobileDocumentsPage =lazyPage(() => import("./features/mobile/MobileDocumentsPage"), "MobileDocumentsPage");
const MobileMePage = lazyPage(() => import("./features/mobile/MobileMePage"), "MobileMePage");
const MobileMessengerPage = lazyPage(() => import("./features/mobile/MobileMessengerPage"), "MobileMessengerPage");
const MobileLeavesPage = lazyPage(() => import("./features/mobile/MobileLeavesPage"), "MobileLeavesPage");
const MobileNoticesPage = lazyPage(() => import("./features/mobile/MobileNoticesPage"), "MobileNoticesPage");
const MobileNotificationsPage = lazyPage(() => import("./features/mobile/MobileNotificationsPage"), "MobileNotificationsPage");
const MobileSchedulePage = lazyPage(() => import("./features/mobile/MobileSchedulePage"), "MobileSchedulePage");
const NoticesPage = lazyPage(() => import("./features/notices/NoticesPage"), "NoticesPage");
const NoticeDetailPage = lazyPage(() => import("./features/notices/NoticeDetailPage"), "NoticeDetailPage");
const NoticeFormPage = lazyPage(() => import("./features/notices/NoticeFormPage"), "NoticeFormPage");
const ApprovalHubPage = lazyPage(() => import("./features/approvalHub/ApprovalHubPage"), "ApprovalHubPage");
const LeavesPage = lazyPage(() => import("./features/leaves/LeavesPage"), "LeavesPage");
const DocumentsPage = lazyPage(() => import("./features/documents/DocumentsPage"), "DocumentsPage");
const ClientsPage = lazyPage(() => import("./features/clients/ClientsPage"), "ClientsPage");
const ClientDetailPage = lazyPage(() => import("./features/clients/ClientDetailPage"), "ClientDetailPage");
const ClientFormPage = lazyPage(() => import("./features/clients/ClientFormPage"), "ClientFormPage");
const ProjectsPage = lazyPage(() => import("./features/projects/ProjectsPage"), "ProjectsPage");
const ProjectFormPage = lazyPage(() => import("./features/projects/ProjectFormPage"), "ProjectFormPage");
const ProjectDeliveryStatsPage = lazyPage(() => import("./features/projects/ProjectDeliveryStatsPage"), "ProjectDeliveryStatsPage");
const GerberViewerPage = lazyPage(() => import("./features/gerber/GerberViewerPage"), "GerberViewerPage");
const ProjectDetailPage = lazyPage(() => import("./features/projects/ProjectDetailPage"), "ProjectDetailPage");
const ProjectDocumentsPage = lazyPage(() => import("./features/projectDocuments/ProjectDocumentsPage"), "ProjectDocumentsPage");
const ProjectDocumentFormPage = lazyPage(() => import("./features/projectDocuments/ProjectDocumentFormPage"), "ProjectDocumentFormPage");
const ProposalFormPage = lazyPage(() => import("./features/proposals/ProposalFormPage"), "ProposalFormPage");
const TransactionsPage = lazyPage(() => import("./features/transactions/TransactionsPage"), "TransactionsPage");
const TransactionFormPage = lazyPage(() => import("./features/transactions/TransactionFormPage"), "TransactionFormPage");
const MaterialsPage = lazyPage(() => import("./features/materials/MaterialsPage"), "MaterialsPage");
const MaterialFormPage = lazyPage(() => import("./features/materials/MaterialFormPage"), "MaterialFormPage");
const MaterialDetailPage = lazyPage(() => import("./features/materials/MaterialDetailPage"), "MaterialDetailPage");
const PaymentsPage = lazyPage(() => import("./features/payments/PaymentsPage"), "PaymentsPage");
const PaymentFormPage = lazyPage(() => import("./features/payments/PaymentFormPage"), "PaymentFormPage");
const UsersPage = lazyPage(() => import("./features/settings/UsersPage"), "UsersPage");
const DevicesPage = lazyPage(() => import("./features/settings/DevicesPage"), "DevicesPage");
const AuditLogsPage = lazyPage(() => import("./features/settings/AuditLogsPage"), "AuditLogsPage");
const UserFormPage = lazyPage(() => import("./features/settings/UserFormPage"), "UserFormPage");
const CompaniesPage = lazyPage(() => import("./features/settings/CompaniesPage"), "CompaniesPage");
const PartnerAccountsPage = lazyPage(() => import("./features/settings/PartnerAccountsPage"), "PartnerAccountsPage");
const MessengerPage = lazyPage(() => import("./features/messenger/MessengerPage"), "MessengerPage");
const MailPage = lazyPage(() => import("./features/mail/MailPage"), "MailPage");
const CalendarPage = lazyPage(() => import("./features/schedule/CalendarPage"), "CalendarPage");
const HelpPage = lazyPage(() => import("./features/help/HelpPage"), "HelpPage");

function usePrefetchPages(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const run = () => {
      console.debug(`[App] 화면 미리 받기: ${pageLoaders.length}개`);
      pageLoaders.forEach((load) => load().catch(() => undefined));
    };
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1500));
    const handle = idle(run);
    return () => (window.cancelIdleCallback ?? window.clearTimeout)(handle);
  }, [enabled]);
}

const pageFallback = <p className="p-8 text-sm text-text-muted">불러오는 중...</p>;

function DashboardRoute() {
  const { user } = useAuth();
  // 폰 화면 폭으로 처음 접속하면 모바일 화면으로 보낸다 (TabShell 에서 처리. 모바일 홈의 "PC 화면으로 보기"로 이 탭에서는 해제 가능).
  return user?.role === "site_admin" ? <SiteAdminDashboardPage /> : <DashboardPage />;
}

/** 모바일 화면(/m/*) 공통 접근 규칙: 로그인 필수, 메뉴 권한은 PC와 동일하게 적용한다. */
function mobileRoute(element: ReactNode, options: { menuKey?: MenuPermissionKey; siteAdminAllowed?: boolean } = {}) {
  return (
    <ProtectedRoute siteAdminAllowed={options.siteAdminAllowed} menuKey={options.menuKey}>
      {element}
    </ProtectedRoute>
  );
}

/** PC 화면들. 탭마다 하나씩 그려진다 (components/layout/tabs/TabShell). */
const desktopRoutes = (
  <Routes>
      <Route
        path="/"
        element={
          <ProtectedRoute siteAdminAllowed>
            <DashboardRoute />
          </ProtectedRoute>
        }
      />
      <Route
        path="/schedule"
        element={
          <ProtectedRoute siteAdminAllowed>
            <CalendarPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/help"
        element={
          <ProtectedRoute siteAdminAllowed>
            <HelpPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/approval"
        element={
          <ProtectedRoute>
            <ApprovalHubPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/leaves"
        element={
          <ProtectedRoute>
            <LeavesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/documents"
        element={
          <ProtectedRoute>
            <DocumentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects"
        element={
          <ProtectedRoute menuKey="projects">
            <ProjectsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects/new"
        element={
          <ProtectedRoute menuKey="projects">
            <ProjectFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects/delivery-stats"
        element={
          <ProtectedRoute menuKey="projects">
            <ProjectDeliveryStatsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects/:id"
        element={
          <ProtectedRoute menuKey="projects">
            <ProjectDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects/:id/documents/new"
        element={
          <ProtectedRoute menuKey="projects">
            <ProjectDocumentFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/project-documents"
        element={
          <ProtectedRoute>
            <ProjectDocumentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/project-documents/new"
        element={
          <ProtectedRoute>
            <ProjectDocumentFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/proposals/new"
        element={
          <ProtectedRoute>
            <ProposalFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/contacts"
        element={
          <ProtectedRoute>
            <ContactsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/clients"
        element={
          <ProtectedRoute menuKey="clients">
            <ClientsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/clients/new"
        element={
          <ProtectedRoute menuKey="clients">
            <ClientFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/clients/:id"
        element={
          <ProtectedRoute menuKey="clients">
            <ClientDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/clients/:id/edit"
        element={
          <ProtectedRoute menuKey="clients">
            <ClientFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tax-invoices"
        element={
          <ProtectedRoute menuKey="tax_invoice">
            <ProjectDocumentsPage lockedDocType="tax_invoice" />
          </ProtectedRoute>
        }
      />
      <Route
        path="/transactions"
        element={
          <ProtectedRoute menuKey="transactions">
            <TransactionsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/transactions/new"
        element={
          <ProtectedRoute menuKey="transactions">
            <TransactionFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/transactions/:id/edit"
        element={
          <ProtectedRoute menuKey="transactions">
            <TransactionFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/materials"
        element={
          <ProtectedRoute>
            <MaterialsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/materials/new"
        element={
          <ProtectedRoute>
            <MaterialFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/materials/:id/edit"
        element={
          <ProtectedRoute>
            <MaterialFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/materials/:id"
        element={
          <ProtectedRoute>
            <MaterialDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/payments"
        element={
          <ProtectedRoute menuKey="payments">
            <PaymentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/payments/:id/edit"
        element={
          <ProtectedRoute menuKey="payments">
            <PaymentFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/payments/new"
        element={
          <ProtectedRoute menuKey="payments">
            <PaymentFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/notices"
        element={
          <ProtectedRoute siteAdminAllowed menuKey="notices">
            <NoticesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/notices/new"
        element={
          <ProtectedRoute requireAdmin siteAdminAllowed>
            <NoticeFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/notices/:id"
        element={
          <ProtectedRoute siteAdminAllowed menuKey="notices">
            <NoticeDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/notices/:id/edit"
        element={
          <ProtectedRoute requireAdmin siteAdminAllowed>
            <NoticeFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/mail"
        element={
          <ProtectedRoute siteAdminAllowed>
            <MailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/messenger"
        element={
          <ProtectedRoute siteAdminAllowed>
            <MessengerPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/messenger/:conversationId"
        element={
          <ProtectedRoute siteAdminAllowed>
            <MessengerPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute requireAdmin siteAdminAllowed>
            <UsersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/companies"
        element={
          <ProtectedRoute requireAdmin siteAdminAllowed>
            <CompaniesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/partners"
        element={
          <ProtectedRoute requireAdmin siteAdminAllowed>
            <PartnerAccountsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/audit-logs"
        element={
          // 대표 전용 (사이트 관리자는 볼 수 없다: 서버 API 도 대표만 허용)
          <ProtectedRoute requireAdmin>
            <AuditLogsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/devices"
        element={
          // 대표 전용 (서버 API 도 대표만 허용): 어느 PC 에서 카드 로그인을 받을지는 대표가 정한다
          <ProtectedRoute requireAdmin>
            <DevicesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/users/new"
        element={
          <ProtectedRoute requireAdmin siteAdminAllowed>
            <UserFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/users/:id/edit"
        element={
          <ProtectedRoute requireAdmin siteAdminAllowed>
            <UserFormPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
);

function App() {
  const { user, partner } = useAuth();
  usePrefetchPages(user !== null);
  useOpenConversationFromDesktop(); // 앱에서 메시지 알림을 누르면 그 대화방으로
  useFileDrop(); // 파일 첨부 칸 위에 파일을 끌어다 놓으면 첨부
  useUiThemeSync(); // 직원이 고른 화면 색 테마(계정에 저장)를 PC·모바일 모두에 적용
  useMobilePush(); // 앱(아이폰)에서만: 로그인하면 푸시 토큰 등록, 알림을 탭하면 해당 화면으로 이동
  if (partner) {
    // 협력업체 계정: 공유받은 프로젝트관리 화면만 있다
    return (
      <Suspense fallback={pageFallback}>
        <Routes>
          {/* 직원과 같은 프로젝트관리 화면을 읽기 전용으로 쓴다 (API 는 lib/api.ts 에서 협력업체 경로로 바뀐다) */}
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
      </Suspense>
    );
  }
  return (
    <Suspense fallback={pageFallback}>
    <ScheduleReminderPopup />
    <FilePreviewHost />
    <InvoiceRegisterHost />
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route path="/m" element={mobileRoute(<MobileHome />, { siteAdminAllowed: true })} />
      <Route path="/m/attendance" element={mobileRoute(<MobileAttendancePage />)} />
      <Route path="/m/leaves" element={mobileRoute(<MobileLeavesPage />)} />
      <Route path="/m/notices" element={mobileRoute(<MobileNoticesPage />, { menuKey: "notices", siteAdminAllowed: true })} />
      <Route path="/m/schedule" element={mobileRoute(<MobileSchedulePage />, { siteAdminAllowed: true })} />
      <Route path="/m/clients" element={mobileRoute(<MobileClientsPage />, { menuKey: "clients" })} />
      <Route path="/m/contacts" element={mobileRoute(<MobileContactsPage />)} />
      <Route path="/m/materials" element={mobileRoute(<MobileMaterialsPage />)} />
      <Route path="/m/materials/new" element={mobileRoute(<MobileMaterialFormPage />)} />
      <Route path="/m/materials/:id/edit" element={mobileRoute(<MobileMaterialFormPage />)} />
      <Route path="/m/materials/:id" element={mobileRoute(<MobileMaterialDetailPage />)} />
      <Route path="/m/receive" element={mobileRoute(<MobileReceivePage />)} />
      <Route path="/m/card" element={mobileRoute(<MobileCardPage />, { menuKey: "payments" })} />
      <Route path="/m/notifications"element={mobileRoute(<MobileNotificationsPage />, { siteAdminAllowed: true })} />
      <Route path="/m/approvals" element={mobileRoute(<MobileApprovalsPage />)} />
      <Route path="/m/documents" element={mobileRoute(<MobileDocumentsPage />)} />
      <Route path="/m/me" element={mobileRoute(<MobileMePage />, { siteAdminAllowed: true })} />
      <Route path="/m/messenger" element={mobileRoute(<MobileMessengerPage />, { siteAdminAllowed: true })} />
      <Route path="/m/messenger/:conversationId" element={mobileRoute(<MobileMessengerPage />, { siteAdminAllowed: true })} />

      <Route path="/gerber-viewer/:projectId" element={<ProtectedRoute menuKey="projects"><GerberViewerPage /></ProtectedRoute>} />

      <Route
        path="/*"
        element={
          <ProtectedRoute siteAdminAllowed>
            <TabShell routes={desktopRoutes} />
          </ProtectedRoute>
        }
      />
    </Routes>
    </Suspense>
  );
}

export default App;
