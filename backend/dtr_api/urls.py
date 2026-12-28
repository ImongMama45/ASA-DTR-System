from django.urls import path, include
from rest_framework.routers import DefaultRouter
from . import views
from . import auth_views
from . import storage_views
from . import system_settings_views

router = DefaultRouter()
router.register(r'employees', views.EmployeeViewSet, basename='employee')
router.register(r'batches', views.DTRBatchViewSet)
router.register(r'treasury/transactions', views.TreasuryTransactionViewSet, basename='treasury-transaction')

urlpatterns = [
    path('', include(router.urls)),
    path('health/', views.health_check, name='health-check'),
    path('sync/', views.sync_view, name='sync'),
    path('dashboard/analytics/', views.dashboard_analytics, name='dashboard-analytics'),
    path('dashboard/', views.dashboard_view, name='dashboard'),
    path('fund-payments/', views.fund_payments_list, name='fund-payments-list'),
    path('fund-payments/upsert/', views.fund_payment_upsert, name='fund-payment-upsert'),
    path('sheets-sync-now/', views.sheets_sync_now, name='sheets-sync-now'),
    path('sheets-sync-status/', views.sheets_sync_status, name='sheets-sync-status'),
    path('treasury/summary/', views.treasury_summary, name='treasury-summary'),
    path('treasury/admin-clean/', views.admin_clean_treasury, name='treasury-admin-clean'),
    # ── Auth endpoints ──────────────────────────────────────────────────────
    path('auth/login/', auth_views.login_view, name='auth-login'),
    path('auth/token/refresh/', auth_views.token_refresh_view, name='auth-token-refresh'),
    path('auth/me/', auth_views.me_view, name='auth-me'),
    path('auth/change-password/', auth_views.change_password_view, name='auth-change-password'),
    path('auth/set-password/<int:user_id>/', auth_views.set_password_view, name='auth-set-password'),
    path('auth/logout/', auth_views.logout_view, name='auth-logout'),
    
    # ── Settings ────────────────────────────────────────────────────────
    path('settings/profile-pic/', auth_views.update_profile_pic, name='settings-profile-pic'),
    path('settings/activity-logs/', auth_views.get_activity_logs, name='settings-activity-logs'),
    path('settings/colleagues/', auth_views.get_office_colleagues, name='settings-colleagues'),
    path('settings/update-profile-info/', auth_views.update_profile_info, name='settings-update-profile-info'),

    # ── User management (SuperAdmin only) ───────────────────────────────────
    path('auth/users/', auth_views.users_list_view, name='auth-users-list'),
    path('auth/users/create/', auth_views.create_user_view, name='auth-users-create'),
    path('auth/set-role/<int:user_id>/', auth_views.set_role_view, name='auth-set-role'),
    path('auth/toggle-active/<int:user_id>/', auth_views.toggle_active_view, name='auth-toggle-active'),
    path('auth/heartbeat/', auth_views.heartbeat_view, name='auth-heartbeat'),
    path('auth/online-users/', auth_views.online_users_view, name='auth-online-users'),
    path('auth/verify-password/', auth_views.verify_password_view, name='auth-verify-password'),
    path('attachments/upload/', views.attachment_upload, name='attachment-upload'),
    path('attachments/<int:attachment_id>/download/', views.attachment_download, name='attachment-download'),

    # ── Attendance System ──────────────────────────────────────────────────
    path('attendance/scan/', views.attendance_scan, name='attendance-scan'),
    path('attendance/scan-status/', views.attendance_scan_status, name='attendance-scan-status'),
    path('attendance/scanner-cache/', views.attendance_scanner_cache, name='attendance-scanner-cache'),
    path('attendance/stats/', views.attendance_stats, name='attendance-stats'),
    path('attendance/leaderboard/', views.attendance_leaderboard, name='attendance-leaderboard'),
    path('attendance/history/', views.attendance_history, name='attendance-history'),
    path('attendance/live/', views.attendance_live, name='attendance-live'),
    path('attendance/anomalies/', views.attendance_anomalies, name='attendance-anomalies'),
    path('attendance/anomalies/<int:anomaly_id>/review/', views.attendance_anomaly_review, name='attendance-anomaly-review'),
    path('attendance/manual/', views.attendance_manual, name='attendance-manual'),
    path('attendance/manual/check/', views.attendance_manual_check, name='attendance-manual-check'),
    path('attendance/employee/<int:employee_id>/', views.attendance_employee, name='attendance-employee'),
    path('attendance/generate-qr/<int:employee_id>/', views.attendance_generate_qr, name='attendance-generate-qr'),
    path('attendance/tardiness/', views.attendance_tardiness, name='attendance-tardiness'),
    # ── DTR Endpoint ────────────────────────────────────────────────────────────
    path('dtr/endpoint/', views.dtr_endpoint_view, name='dtr-endpoint'),
    # ── Storage Management (SuperAdmin only) ────────────────────────────────────
    path('storage/usage/',        storage_views.storage_usage,         name='storage-usage'),
    path('storage/gallery/',      storage_views.storage_gallery,       name='storage-gallery'),
    path('storage/gallery/delete/', storage_views.storage_gallery_delete, name='storage-gallery-delete'),
    path('storage/bulk-cleanup/', storage_views.bulk_cleanup,          name='storage-bulk-cleanup'),
    path('storage/orphans/',      storage_views.storage_orphans,       name='storage-orphans'),
    path('storage/orphans/delete/', storage_views.storage_orphans_delete, name='storage-orphans-delete'),
    path('storage/audit-log/',    storage_views.storage_audit_log,     name='storage-audit-log'),
    # ── System Settings (System Admin only) ─────────────────────────────────────
    path('system-settings/',      system_settings_views.system_settings_view,    name='system-settings'),
    path('system-settings/logo/', system_settings_views.system_settings_logo_upload, name='system-settings-logo'),
    path('system-settings/logo/delete/', system_settings_views.system_settings_logo_delete, name='system-settings-logo-delete'),
]
