"""
storage_views.py — Data & Storage Management endpoints (SuperAdmin only).

All views enforce SuperAdmin via _require_superadmin().
"""

import re
import logging

from django.db.models import Q
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework import status
from django.core.paginator import Paginator

from .models import (
    UserProfile, AttendanceRecord, StorageAuditLog, Employee
)

logger = logging.getLogger(__name__)

# ── Cloudinary public_id extraction ────────────────────────────────────────────
_PUBLIC_ID_RE = re.compile(r'upload/(?:v\d+/)?(.+?)\.\w+$')

def _extract_public_id(url: str) -> str:
    """Derive public_id from a Cloudinary URL. Returns '' if URL is not Cloudinary."""
    if not url:
        return ''
    m = _PUBLIC_ID_RE.search(url)
    return m.group(1) if m else ''


def _resolve_public_id(stored_id: str, url: str) -> str:
    """Use stored public_id if available; fall back to regex extraction."""
    return stored_id if stored_id else _extract_public_id(url)


# ── SuperAdmin guard ────────────────────────────────────────────────────────────
def _require_superadmin(request):
    """Returns a 403 Response unless the user's role has "Data & Storage Management"."""
    from .permissions import has_cap, CAP_STORAGE
    if not has_cap(request, CAP_STORAGE):
        return Response({'error': 'Your role does not have permission to manage data and storage.'}, status=403)
    return None


def _actor_name(user):
    try:
        return user.profile.employee.name if user.profile.employee else user.username
    except Exception:
        return user.username


# ── Thumbnail URL helper ────────────────────────────────────────────────────────
def _thumbnail_url(url: str) -> str:
    """Insert w_300,c_fill Cloudinary transform into the URL."""
    if not url:
        return ''
    return url.replace('/upload/', '/upload/w_300,c_fill/', 1)


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/storage/usage/
# ─────────────────────────────────────────────────────────────────────────────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def storage_usage(request):
    guard = _require_superadmin(request)
    if guard:
        return guard

    try:
        import cloudinary.api
        raw = cloudinary.api.usage()
    except Exception as e:
        logger.error('Cloudinary usage API failed: %s', e)
        return Response({'error': 'Could not fetch Cloudinary usage.'}, status=502)

    return Response({
        'cloudinary': {
            'storage': {
                'usage_bytes': raw.get('storage', {}).get('usage', 0),
            },
            'bandwidth': {
                'usage_bytes': raw.get('bandwidth', {}).get('usage', 0),
            },
            'transformations': {
                'usage': raw.get('transformations', {}).get('usage', 0),
            },
            'credits': {
                'used':         raw.get('credits', {}).get('usage', 0),
                'limit':        raw.get('credits', {}).get('limit', 25.0),
                'used_percent': raw.get('credits', {}).get('used_percent', 0),
            },
            'resources': raw.get('resources', 0),
            'objects':   raw.get('objects', {}).get('usage', 0),
        },
        'drive': None,  # deferred until Drive integration is active
    })


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/storage/gallery/
# ─────────────────────────────────────────────────────────────────────────────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def storage_gallery(request):
    guard = _require_superadmin(request)
    if guard:
        return guard

    item_type = request.GET.get('type', 'all')   # all | profile_pic | proof_image
    sort      = request.GET.get('sort', 'newest') # newest | oldest | active_first | archived_first
    status_f  = request.GET.get('status', 'all')  # all | active | archived
    search_q  = request.GET.get('search', '').strip()
    page_num  = int(request.GET.get('page', 1))
    page_size = int(request.GET.get('page_size', 30))

    items = []

    # ── Profile pictures ───────────────────────────────────────────────────────
    if item_type in ('all', 'profile_pic'):
        qs = (
            UserProfile.objects
            .exclude(profile_pic__isnull=True)
            .exclude(profile_pic='')
            .select_related('user', 'employee')
        )
        # Status filter
        if status_f == 'active':
            qs = qs.filter(employee__is_active=True)
        elif status_f == 'archived':
            qs = qs.filter(employee__is_active=False)

        # Search filter
        if search_q:
            qs = qs.filter(Q(employee__name__icontains=search_q) | Q(user__username__icontains=search_q))

        for p in qs:
            emp = p.employee
            items.append({
                'id':               p.pk,
                'type':             'profile_pic',
                'url':              p.profile_pic,
                'thumbnail_url':    _thumbnail_url(p.profile_pic),
                'public_id':        _resolve_public_id(p.cloudinary_public_id, p.profile_pic),
                'owner_name':       emp.name if emp else p.user.username,
                'employee_is_active': emp.is_active if emp else None,
                'uploaded_at':      p.profile_pic_uploaded_at.isoformat() if p.profile_pic_uploaded_at else None,
                'linked_record_id': p.pk,
            })

    # ── Attendance proof images ────────────────────────────────────────────────
    if item_type in ('all', 'proof_image'):
        qs = (
            AttendanceRecord.objects
            .filter(source='MANUAL')
            .exclude(proof_image__isnull=True)
            .exclude(proof_image='')
            .select_related('employee')
            .order_by('-timestamp')
        )
        # Status filter
        if status_f == 'active':
            qs = qs.filter(employee__is_active=True)
        elif status_f == 'archived':
            qs = qs.filter(employee__is_active=False)

        # Search filter
        if search_q:
            qs = qs.filter(employee__name__icontains=search_q)

        for r in qs:
            emp = r.employee
            items.append({
                'id':               r.pk,
                'type':             'proof_image',
                'url':              r.proof_image,
                'thumbnail_url':    _thumbnail_url(r.proof_image),
                'public_id':        _resolve_public_id(r.proof_image_public_id, r.proof_image),
                'owner_name':       emp.name if emp else '[Deleted Employee]',
                'employee_is_active': emp.is_active if emp else None,
                'uploaded_at':      r.timestamp.isoformat(),
                'scan_type':        r.scan_type,
                'linked_record_id': r.pk,
            })

    # ── Sort ───────────────────────────────────────────────────────────────────
    def _sort_key(item):
        ts = item.get('uploaded_at') or ''
        active = item.get('employee_is_active')
        if sort == 'newest':
            return (-(ord(ts[0]) if ts else 0), ts)  # lexicographic desc
        if sort == 'oldest':
            return ts
        if sort == 'active_first':
            return (0 if active else 1, ts)
        if sort == 'archived_first':
            return (0 if not active else 1, ts)
        return ts

    # Simple sort: newest/oldest by uploaded_at string (ISO sorts lexicographically)
    reverse = sort in ('newest', 'archived_first')
    if sort in ('newest', 'oldest'):
        items.sort(key=lambda x: x.get('uploaded_at') or '', reverse=(sort == 'newest'))
    elif sort == 'active_first':
        items.sort(key=lambda x: (0 if x.get('employee_is_active') else 1, x.get('uploaded_at') or ''), reverse=False)
    elif sort == 'archived_first':
        items.sort(key=lambda x: (1 if x.get('employee_is_active') else 0, x.get('uploaded_at') or ''), reverse=False)

    # ── Paginate ───────────────────────────────────────────────────────────────
    paginator = Paginator(items, page_size)
    page_obj  = paginator.get_page(page_num)

    return Response({
        'results':    list(page_obj),
        'total':      paginator.count,
        'page':       page_num,
        'page_size':  page_size,
        'num_pages':  paginator.num_pages,
    })


# ─────────────────────────────────────────────────────────────────────────────
# DELETE /api/storage/gallery/
# ─────────────────────────────────────────────────────────────────────────────
@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def storage_gallery_delete(request):
    """Delete a single image from Cloudinary and nullify the DB field.

    Body: { "type": "profile_pic"|"proof_image", "id": <int>,
            "force": true,          ← required for Active-SA profile pics
            "confirm_name": "..." } ← required for force; must match employee name (stripped)
    """
    guard = _require_superadmin(request)
    if guard:
        return guard

    item_type  = request.data.get('type')
    item_id    = request.data.get('id')
    force      = request.data.get('force', False)
    confirm_nm = str(request.data.get('confirm_name', '')).strip()

    if item_type not in ('profile_pic', 'proof_image') or not item_id:
        return Response({'error': 'type and id are required.'}, status=400)

    # ── Resolve the record ─────────────────────────────────────────────────────
    if item_type == 'profile_pic':
        obj = UserProfile.objects.select_related('employee').filter(pk=item_id).first()
        if not obj:
            return Response({'error': 'Profile not found.'}, status=404)

        emp = obj.employee
        # Active SA guard (server-enforced)
        if emp and emp.is_active and not force:
            return Response(
                {'error': 'ACTIVE_SA_GUARD',
                 'message': f'{emp.name} is an active SA. Set force=true and provide confirm_name to proceed.'},
                status=403
            )
        if emp and emp.is_active and force:
            if confirm_nm.lower() != emp.name.strip().lower():
                return Response(
                    {'error': 'CONFIRM_NAME_MISMATCH',
                     'message': 'confirm_name does not match the SA\'s name. Check spelling (whitespace is ignored).'},
                    status=403
                )

        public_id = _resolve_public_id(obj.cloudinary_public_id, obj.profile_pic)
        owner_name = emp.name if emp else obj.user.username
        url_to_delete = obj.profile_pic

    else:  # proof_image
        obj = AttendanceRecord.objects.select_related('employee').filter(pk=item_id).first()
        if not obj:
            return Response({'error': 'Attendance record not found.'}, status=404)
        if not obj.proof_image:
            return Response({'error': 'No proof image attached to this record.'}, status=400)

        public_id  = _resolve_public_id(obj.proof_image_public_id, obj.proof_image)
        owner_name = obj.employee.name if obj.employee else '[Deleted Employee]'
        url_to_delete = obj.proof_image

    if not public_id:
        return Response(
            {'error': 'Could not resolve Cloudinary public_id for this item. URL may not be a valid Cloudinary URL.'},
            status=400
        )

    # ── Destroy on Cloudinary ──────────────────────────────────────────────────
    try:
        import cloudinary.uploader
        cloudinary.uploader.destroy(public_id)
    except Exception as e:
        logger.error('Cloudinary destroy failed for %s: %s', public_id, e)
        return Response({'error': 'Cloudinary deletion failed.'}, status=502)

    # ── Nullify DB field ───────────────────────────────────────────────────────
    if item_type == 'profile_pic':
        obj.profile_pic = None
        obj.cloudinary_public_id = None
        obj.save(update_fields=['profile_pic', 'cloudinary_public_id'])
        action = 'DELETE_PROFILE_PIC'
        target_type = 'ProfilePic'
    else:
        obj.proof_image = None
        obj.proof_image_public_id = None
        obj.save(update_fields=['proof_image', 'proof_image_public_id'])
        action = 'DELETE_PROOF_IMAGE'
        target_type = 'AttendanceProof'

    # ── Write audit log ────────────────────────────────────────────────────────
    StorageAuditLog.objects.create(
        actor=request.user,
        actor_name=_actor_name(request.user),
        action=action,
        target_type=target_type,
        target_id=str(item_id),
        public_id=public_id,
        detail={'sa_name': owner_name, 'url': url_to_delete, 'forced': bool(force)},
    )

    return Response({'success': True, 'public_id': public_id, 'owner': owner_name})


# ─────────────────────────────────────────────────────────────────────────────
# POST /api/storage/bulk-cleanup/
# ─────────────────────────────────────────────────────────────────────────────
@api_view(['POST'])
@permission_classes([IsAuthenticated])
def bulk_cleanup(request):
    """Delete proof images older than N days.

    Body: { "type": "proof_image", "older_than_days": 90, "dry_run": true|false }
    """
    guard = _require_superadmin(request)
    if guard:
        return guard

    item_type       = request.data.get('type', 'proof_image')
    older_than_days = int(request.data.get('older_than_days', 90))
    dry_run         = str(request.data.get('dry_run', 'true')).lower() != 'false'

    if item_type != 'proof_image':
        return Response({'error': 'Only type=proof_image is supported.'}, status=400)

    from django.utils import timezone
    cutoff_dt = timezone.now() - timezone.timedelta(days=older_than_days)

    qs = (
        AttendanceRecord.objects
        .filter(source='MANUAL', timestamp__lt=cutoff_dt)
        .exclude(proof_image__isnull=True)
        .exclude(proof_image='')
    )

    count = qs.count()

    if dry_run:
        return Response({'dry_run': True, 'count': count, 'older_than_days': older_than_days})

    # ── Real deletion ──────────────────────────────────────────────────────────
    public_ids = []
    for r in qs:
        pid = _resolve_public_id(r.proof_image_public_id, r.proof_image)
        if pid:
            public_ids.append(pid)

    # Chunk into groups of ≤100 (Cloudinary API cap)
    deleted_count = 0
    try:
        import cloudinary.api
        for i in range(0, len(public_ids), 100):
            chunk = public_ids[i:i + 100]
            cloudinary.api.delete_resources(chunk)
            deleted_count += len(chunk)
    except Exception as e:
        logger.error('Cloudinary bulk delete failed: %s', e)
        return Response({'error': 'Cloudinary bulk deletion failed mid-way.', 'deleted_so_far': deleted_count}, status=502)

    # Nullify DB fields in one bulk update
    qs.update(proof_image=None, proof_image_public_id=None)

    # One summary audit log row
    StorageAuditLog.objects.create(
        actor=request.user,
        actor_name=_actor_name(request.user),
        action='BULK_CLEANUP',
        target_type='AttendanceProof',
        target_id=None,
        public_id='',
        detail={'count': deleted_count, 'type': item_type, 'older_than_days': older_than_days},
    )

    return Response({'success': True, 'deleted': deleted_count, 'older_than_days': older_than_days})


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/storage/orphans/
# ─────────────────────────────────────────────────────────────────────────────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def storage_orphans(request):
    """List Cloudinary files that have no matching DB record.
    Follows next_cursor until fully exhausted — no partial scans.
    """
    guard = _require_superadmin(request)
    if guard:
        return guard

    try:
        import cloudinary.api
    except ImportError:
        return Response({'error': 'Cloudinary SDK not available.'}, status=500)

    # ── Fetch all known public_ids from DB ─────────────────────────────────────
    known_ids = set()

    # Profile pics
    for p in UserProfile.objects.exclude(profile_pic__isnull=True).exclude(profile_pic=''):
        pid = _resolve_public_id(p.cloudinary_public_id, p.profile_pic)
        if pid:
            known_ids.add(pid)

    # Proof images
    for r in AttendanceRecord.objects.exclude(proof_image__isnull=True).exclude(proof_image=''):
        pid = _resolve_public_id(r.proof_image_public_id, r.proof_image)
        if pid:
            known_ids.add(pid)

    # ── Scan Cloudinary folders, following cursor pagination ───────────────────
    cloud_files = {}
    for prefix in ('attendance_proofs/', 'dtr_avatars/'):
        next_cursor = None
        while True:
            kwargs = {'type': 'upload', 'prefix': prefix, 'max_results': 500}
            if next_cursor:
                kwargs['next_cursor'] = next_cursor
            try:
                result = cloudinary.api.resources(**kwargs)
            except Exception as e:
                logger.error('Cloudinary resources scan failed for prefix %s: %s', prefix, e)
                return Response({'error': f'Cloudinary scan failed for {prefix}.'}, status=502)

            for resource in result.get('resources', []):
                pid = resource.get('public_id', '')
                if pid:
                    cloud_files[pid] = {
                        'public_id':  pid,
                        'url':        resource.get('secure_url', ''),
                        'bytes':      resource.get('bytes', 0),
                        'created_at': resource.get('created_at', ''),
                    }

            next_cursor = result.get('next_cursor')
            if not next_cursor:
                break

    # ── Diff ───────────────────────────────────────────────────────────────────
    orphan_ids = set(cloud_files.keys()) - known_ids
    orphans    = [cloud_files[pid] for pid in orphan_ids]
    total_bytes = sum(o['bytes'] for o in orphans)

    return Response({'orphans': orphans, 'count': len(orphans), 'total_bytes': total_bytes})


# ─────────────────────────────────────────────────────────────────────────────
# DELETE /api/storage/orphans/
# ─────────────────────────────────────────────────────────────────────────────
@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def storage_orphans_delete(request):
    """Delete a list of orphaned Cloudinary public_ids.

    Body: { "public_ids": ["attendance_proofs/abc", ...] }
    """
    guard = _require_superadmin(request)
    if guard:
        return guard

    public_ids = request.data.get('public_ids', [])
    if not public_ids or not isinstance(public_ids, list):
        return Response({'error': 'public_ids must be a non-empty list.'}, status=400)

    deleted_count = 0
    try:
        import cloudinary.api
        for i in range(0, len(public_ids), 100):  # chunk ≤100
            chunk = public_ids[i:i + 100]
            cloudinary.api.delete_resources(chunk)
            deleted_count += len(chunk)
    except Exception as e:
        logger.error('Cloudinary orphan delete failed: %s', e)
        return Response({'error': 'Cloudinary deletion failed.', 'deleted_so_far': deleted_count}, status=502)

    StorageAuditLog.objects.create(
        actor=request.user,
        actor_name=_actor_name(request.user),
        action='DELETE_ORPHAN',
        target_type='Orphan',
        target_id=None,
        public_id='',
        detail={'count': deleted_count, 'public_ids': public_ids[:50]},  # cap detail to 50 for log size
    )

    return Response({'success': True, 'deleted': deleted_count})


# ─────────────────────────────────────────────────────────────────────────────
# GET /api/storage/audit-log/
# ─────────────────────────────────────────────────────────────────────────────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def storage_audit_log(request):
    """Paginated, read-only view of StorageAuditLog entries."""
    guard = _require_superadmin(request)
    if guard:
        return guard

    page_num  = int(request.GET.get('page', 1))
    page_size = int(request.GET.get('page_size', 50))

    qs = StorageAuditLog.objects.select_related('actor').all()
    paginator = Paginator(qs, page_size)
    page_obj  = paginator.get_page(page_num)

    results = [
        {
            'id':          entry.pk,
            'actor_name':  entry.actor_name,
            'action':      entry.action,
            'target_type': entry.target_type,
            'target_id':   entry.target_id,
            'public_id':   entry.public_id,
            'detail':      entry.detail,
            'created_at':  entry.created_at.isoformat(),
        }
        for entry in page_obj
    ]

    return Response({
        'results':   results,
        'total':     paginator.count,
        'page':      page_num,
        'page_size': page_size,
        'num_pages': paginator.num_pages,
    })
