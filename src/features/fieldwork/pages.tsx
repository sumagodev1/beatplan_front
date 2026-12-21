/**
 * Route entry points of the Phase 9 web screens (one lazily loaded module; each export is a page of src/app/screens.ts).
 */
export { NotificationCentrePage, NotificationSettingsPage } from './Notifications';
export { AttendancePage, MyAttendancePage } from './Attendance';
export { LeavePage, MyLeavePage } from './Leave';
export { VisitDetailPage } from './Visits';
export { ExpensesPage, MyExpensesPage } from './Expenses';
export { TeamLivePage } from './TeamLive';
import { TrackingPage } from './Tracking';
import { VisitMonitorPage } from './Visits';
import { TasksPage } from './Tasks';
import { ExpensesPage } from './Expenses';

export const LiveTrackingPage = () => <TrackingPage />;
export const TrackingCompliancePage = () => <TrackingPage compliance />;
export const VisitsPage = () => <VisitMonitorPage />;
export const MyVisitsPage = () => <VisitMonitorPage mine />;
export const TeamTasksPage = () => <TasksPage />;
export const MyTasksPage = () => <TasksPage mine />;
export const ExpensePoliciesPage = () => <ExpensesPage policies />;
