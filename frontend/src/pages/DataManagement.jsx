import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  HardDrive, Trash2, Search, RefreshCw, AlertTriangle, Download,
  ChevronDown, ChevronUp, X, ZoomIn, Loader2, Image, FileSearch,
  ClipboardList, Shield, ImageOff
} from 'lucide-react';

const API = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

// ─── Helpers ──────────────────────────────────────────────────────────────────
function fmtBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return `${bytes.toFixed(1)} ${units[i]}`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

function csvDownload(rows, filename) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const lines = [keys.join(','), ...rows.map(r => keys.map(k => JSON.stringify(r[k] ?? '')).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ─── Storage Progress Bar ─────────────────────────────────────────────────────
function StorageBar({ label, usageBytes, limitBytes, color }) {
  const pct = limitBytes ? Math.min(100, (usageBytes / limitBytes) * 100) : null;
  const barColor = !pct ? color : pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#22c55e';
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 13, color: '#cbd5e1' }}>
        <span>{label}</span>
        <span>{fmtBytes(usageBytes)}{limitBytes ? ` / ${fmtBytes(limitBytes)}` : ''}</span>
      </div>
      <div style={{ background: 'var(--white)', borderRadius: 6, height: 8, overflow: 'hidden' }}>
        <div style={{
          width: pct != null ? `${pct}%` : '0%',
          height: '100%',
          background: barColor,
          borderRadius: 6,
          transition: 'width 0.6s ease',
          minWidth: pct > 0 ? 6 : 0,
        }} />
      </div>
    </div>
  );
}

// ─── Credits Gauge ────────────────────────────────────────────────────────────
function CreditsGauge({ used, limit }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const color = pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#22c55e';
  const r = 36, circ = 2 * Math.PI * r;
  const dash = circ * (1 - pct / 100);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 8 }}>
      <svg width={90} height={90} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={45} cy={45} r={r} fill="none" stroke="var(--white)" strokeWidth={10} />
        <circle cx={45} cy={45} r={r} fill="none" stroke={color} strokeWidth={10}
          strokeDasharray={circ} strokeDashoffset={dash}
          style={{ transition: 'stroke-dashoffset 0.6s ease, stroke 0.3s' }} />
      </svg>
      <div>
        <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)' }}>
          {used.toFixed(2)} <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>/ {limit} credits</span>
        </div>
        <div style={{ fontSize: 13, color: pct >= 70 ? color : 'var(--text-muted)', marginTop: 2 }}>
          {pct.toFixed(1)}% used — Cloudinary Free Plan
        </div>
      </div>
    </div>
  );
}

// ─── Image Card ───────────────────────────────────────────────────────────────
function ImageCard({ item, onDelete, onExpand }) {
  const isActive = item.employee_is_active;
  const badgeColor = isActive ? '#22c55e' : 'var(--text-muted)';
  const [imgError, setImgError] = useState(false);

  return (
    <div style={{
      position: 'relative',
      aspectRatio: '1',
      background: 'var(--gray)',
      borderRadius: 10,
      overflow: 'hidden',
      cursor: 'zoom-in',
      boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
    }}
      onMouseEnter={e => { e.currentTarget.querySelector('.overlay-ui').style.opacity = 1; }}
      onMouseLeave={e => { e.currentTarget.querySelector('.overlay-ui').style.opacity = 0; }}
      onClick={() => onExpand(item)}
    >
      {imgError ? (
        <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
          <ImageOff size={24} style={{ marginBottom: 4 }} />
          <span style={{ fontSize: 10, fontWeight: 600 }}>Missing File</span>
        </div>
      ) : (
        <img
          src={item.thumbnail_url || item.url}
          alt={item.owner_name}
          loading="lazy"
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          onError={() => setImgError(true)}
        />
      )}

      {/* Overlay UI (Name + Delete) */}
      <div className="overlay-ui" style={{
        position: 'absolute', inset: 0,
        background: 'linear-gradient(to bottom, rgba(0,0,0,0.4) 0%, transparent 40%, transparent 60%, rgba(0,0,0,0.8) 100%)',
        opacity: 0, transition: 'opacity 0.2s',
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 10
      }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            onClick={e => { e.stopPropagation(); onDelete(item); }}
            style={{
              background: '#ef4444', border: 'none', borderRadius: '50%',
              width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'white', cursor: 'pointer', boxShadow: '0 2px 6px rgba(0,0,0,0.4)'
            }}
            title="Delete Image"
          >
            <Trash2 size={14} />
          </button>
        </div>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
            <div style={{ width: 8, height: 8, borderRadius: '50%', background: badgeColor }} title={isActive ? 'Active' : 'Archived'} />
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {item.owner_name}
            </div>
          </div>
          <div style={{ fontSize: 10, color: '#cbd5e1' }}>
            {item.type === 'proof_image' ? 'Attendance Proof' : 'Profile Photo'}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Lightbox ─────────────────────────────────────────────────────────────────
function Lightbox({ item, onClose }) {
  if (!item) return null;
  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }} onClick={onClose}>
      <div style={{ position: 'relative', maxWidth: '90vw', maxHeight: '90vh' }}
        onClick={e => e.stopPropagation()}>
        <img src={item.url} alt={item.owner_name} style={{ maxWidth: '100%', maxHeight: '80vh', borderRadius: 10, display: 'block' }} />
        <div style={{ marginTop: 12, textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>
          <strong style={{ color: '#f1f5f9' }}>{item.owner_name}</strong>
          {item.uploaded_at && <> · {fmtDate(item.uploaded_at)}</>}
          {' · '}{item.type === 'proof_image' ? 'Attendance Proof' : 'Profile Picture'}
        </div>
        <button onClick={onClose} style={{
          position: 'absolute', top: -12, right: -12, background: '#ef4444', border: 'none',
          borderRadius: '50%', width: 32, height: 32, cursor: 'pointer', display: 'flex',
          alignItems: 'center', justifyContent: 'center', color: 'white',
        }}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

// ─── Delete Confirm Modal ─────────────────────────────────────────────────────
function DeleteModal({ item, onConfirm, onCancel, loading }) {
  const [confirmName, setConfirmName] = useState('');
  if (!item) return null;

  const isActiveProfile = item.type === 'profile_pic' && item.employee_is_active;
  const canConfirm = !isActiveProfile || confirmName.trim().toLowerCase() === item.owner_name.trim().toLowerCase();

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: 'var(--white)', border: '1px solid var(--gray-border)', borderRadius: 14, padding: 28, maxWidth: 420, width: '90%', boxShadow: 'var(--shadow-lg)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <AlertTriangle size={20} color="#f59e0b" />
          <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)' }}>
            {isActiveProfile ? 'Delete Active SA Profile Picture' : 'Delete Image'}
          </span>
        </div>

        {item.type === 'proof_image' && (
          <p style={{ color: 'var(--text-muted)', fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
            This will remove the proof photo for <strong style={{ color: 'var(--text)' }}>{item.owner_name}</strong>'s manual entry on <strong style={{ color: 'var(--text)' }}>{fmtDate(item.uploaded_at)}</strong>.
            The attendance record itself is <strong style={{ color: '#22c55e' }}>preserved</strong>.
          </p>
        )}

        {item.type === 'profile_pic' && !isActiveProfile && (
          <p style={{ color: 'var(--text-muted)', fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
            This removes <strong style={{ color: 'var(--text)' }}>{item.owner_name}</strong>'s profile photo. Their account and all DTR data stay <strong style={{ color: '#22c55e' }}>intact</strong>.
          </p>
        )}

        {isActiveProfile && (
          <>
            <p style={{ color: '#f59e0b', fontSize: 13, lineHeight: 1.6, marginBottom: 12 }}>
              <Shield size={13} style={{ display: 'inline', marginRight: 4 }} />
              <strong>{item.owner_name}</strong> is an <strong>active SA</strong>. Type their full name below to confirm this force-delete.
            </p>
            <input
              type="text"
              placeholder={`Type "${item.owner_name}" to confirm`}
              value={confirmName}
              onChange={e => setConfirmName(e.target.value)}
              style={{
                width: '100%', padding: '9px 12px', background: 'var(--white)', border: '1px solid var(--gray-border)',
                borderRadius: 8, color: 'var(--text)', fontSize: 14, marginBottom: 16, boxSizing: 'border-box',
              }}
            />
          </>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button onClick={onCancel} style={{ padding: '8px 18px', background: 'transparent', border: '1px solid var(--gray-border)', borderRadius: 8, color: 'var(--text-muted)', cursor: 'pointer', fontSize: 14 }}>
            Cancel
          </button>
          <button
            onClick={() => onConfirm(item, isActiveProfile ? confirmName : null)}
            disabled={!canConfirm || loading}
            style={{
              padding: '8px 18px', background: canConfirm && !loading ? '#ef4444' : '#374151',
              border: 'none', borderRadius: 8, color: 'white', cursor: canConfirm && !loading ? 'pointer' : 'not-allowed',
              fontSize: 14, display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            {loading && <Loader2 size={14} style={{ animation: 'spin 0.8s linear infinite' }} />}
            {isActiveProfile ? 'Force Delete' : 'Delete Image'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
export default function DataManagement({ isOnline }) {
  const { authFetch } = useAuth();

  // ── State ──────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState('gallery');  // gallery | orphans | audit
  const [usage, setUsage] = useState(null);
  const [usageLoading, setUsageLoading] = useState(true);

  // Gallery
  const [gallerySearch, setGallerySearch] = useState('');
  const [galleryType, setGalleryType] = useState('all');
  const [gallerySort, setGallerySort] = useState('newest');
  const [galleryStatus, setGalleryStatus] = useState('all');
  const [gallery, setGallery] = useState([]);
  const [galleryPage, setGalleryPage] = useState(1);
  const [galleryTotal, setGalleryTotal] = useState(0);
  const [galleryPages, setGalleryPages] = useState(1);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [lightboxItem, setLightboxItem] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Bulk cleanup
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDays, setBulkDays] = useState(90);
  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkLoading, setBulkLoading] = useState(false);

  // Orphans
  const [orphans, setOrphans] = useState(null);
  const [orphanLoading, setOrphanLoading] = useState(false);
  const [selectedOrphans, setSelectedOrphans] = useState(new Set());
  const [orphanDeleting, setOrphanDeleting] = useState(false);

  // Audit log
  const [auditRows, setAuditRows] = useState([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPages, setAuditPages] = useState(1);
  const [auditLoading, setAuditLoading] = useState(false);

  // ── Fetchers ───────────────────────────────────────────────────────────────
  const fetchUsage = useCallback(async () => {
    setUsageLoading(true);
    try {
      const res = await authFetch(`${API}/storage/usage/`);
      if (res.ok) setUsage((await res.json()).cloudinary);
    } catch { }
    setUsageLoading(false);
  }, [authFetch]);

  const fetchGallery = useCallback(async (page = 1, append = false) => {
    setGalleryLoading(true);
    try {
      const params = new URLSearchParams({ type: galleryType, sort: gallerySort, status: galleryStatus, page, search: gallerySearch });
      const res = await authFetch(`${API}/storage/gallery/?${params}`);
      if (res.ok) {
        const data = await res.json();
        setGallery(prev => append ? [...prev, ...data.results] : data.results);
        setGalleryTotal(data.total);
        setGalleryPages(data.num_pages);
        setGalleryPage(page);
      }
    } catch { }
    setGalleryLoading(false);
  }, [authFetch, galleryType, gallerySort, galleryStatus, gallerySearch]);

  const fetchAudit = useCallback(async (page = 1) => {
    setAuditLoading(true);
    try {
      const res = await authFetch(`${API}/storage/audit-log/?page=${page}&page_size=50`);
      if (res.ok) {
        const data = await res.json();
        setAuditRows(data.results);
        setAuditTotal(data.total);
        setAuditPages(data.num_pages);
        setAuditPage(page);
      }
    } catch { }
    setAuditLoading(false);
  }, [authFetch]);

  useEffect(() => { fetchUsage(); }, [fetchUsage]);

  // Debounced gallery fetch
  useEffect(() => {
    if (activeTab !== 'gallery') return;
    const t = setTimeout(() => fetchGallery(1, false), 400);
    return () => clearTimeout(t);
  }, [fetchGallery, activeTab]);

  useEffect(() => { if (activeTab === 'audit') fetchAudit(1); }, [activeTab]);

  // ── Delete ─────────────────────────────────────────────────────────────────
  async function handleDeleteConfirm(item, confirmName) {
    setDeleteLoading(true);
    setDeleteError('');
    try {
      const body = { type: item.type, id: item.id };
      if (confirmName !== null) { body.force = true; body.confirm_name = confirmName; }
      const res = await authFetch(`${API}/storage/gallery/delete/`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { setDeleteError(data.message || data.error || 'Delete failed.'); return; }
      setDeleteTarget(null);

      // Opt: remove from local state without refetch to maintain infinite scroll position
      setGallery(prev => prev.filter(x => x.id !== item.id || x.type !== item.type));
      setGalleryTotal(prev => Math.max(0, prev - 1));
      fetchUsage();
    } catch (e) { setDeleteError('Network error.'); }
    setDeleteLoading(false);
  }

  // ── Bulk cleanup ───────────────────────────────────────────────────────────
  async function handleBulkPreview() {
    setBulkLoading(true); setBulkPreview(null);
    try {
      const res = await authFetch(`${API}/storage/bulk-cleanup/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'proof_image', older_than_days: bulkDays, dry_run: true }),
      });
      if (res.ok) setBulkPreview(await res.json());
    } catch { }
    setBulkLoading(false);
  }

  async function handleBulkConfirm() {
    setBulkLoading(true);
    try {
      await authFetch(`${API}/storage/bulk-cleanup/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'proof_image', older_than_days: bulkDays, dry_run: false }),
      });
      setBulkPreview(null);
      fetchGallery(1);
      fetchUsage();
    } catch { }
    setBulkLoading(false);
  }

  // ── Orphan sweeper ─────────────────────────────────────────────────────────
  async function handleOrphanScan() {
    setOrphanLoading(true); setOrphans(null); setSelectedOrphans(new Set());
    try {
      const res = await authFetch(`${API}/storage/orphans/`);
      if (res.ok) setOrphans(await res.json());
    } catch { }
    setOrphanLoading(false);
  }

  async function handleOrphanDelete() {
    setOrphanDeleting(true);
    try {
      const pids = [...selectedOrphans];
      await authFetch(`${API}/storage/orphans/delete/`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ public_ids: pids }),
      });
      setOrphans(prev => prev ? { ...prev, orphans: prev.orphans.filter(o => !selectedOrphans.has(o.public_id)) } : null);
      setSelectedOrphans(new Set());
      fetchUsage();
    } catch { }
    setOrphanDeleting(false);
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  const TAB_STYLE = (t) => ({
    padding: '9px 18px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 14, fontWeight: 500,
    background: activeTab === t ? 'var(--navy)' : 'transparent',
    color: activeTab === t ? '#fff' : 'var(--text-muted)',
    transition: 'background 0.15s, color 0.15s',
  });

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', padding: '0 0 40px' }}>


      {/* ── Storage Overview ─────────────────────────────────────────────────── */}
      <div style={{
        background: 'var(--white)', border: '1px solid var(--gray-border)', borderRadius: 14,
        padding: 24, marginBottom: 24,
        display: 'grid', gridTemplateColumns: '1fr auto', gap: 32, alignItems: 'start',
      }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--navy)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
            ☁ Cloudinary Usage
          </div>
          {usageLoading ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>Loading…</div>
          ) : usage ? (
            <>
              <StorageBar label="Storage" usageBytes={usage.storage?.usage_bytes} limitBytes={null} color="var(--navy)" />
              <StorageBar label="Bandwidth" usageBytes={usage.bandwidth?.usage_bytes} limitBytes={null} color="#06b6d4" />
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                Transformations: {(usage.transformations?.usage || 0).toLocaleString()} calls · {usage.resources || 0} files stored
              </div>
            </>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Could not load usage data.</div>
          )}
        </div>
        <div style={{ textAlign: 'center', minWidth: 200 }}>
          {usage?.credits && <CreditsGauge used={usage.credits.used} limit={usage.credits.limit} />}
          <button onClick={fetchUsage} style={{
            marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '6px 14px', background: 'transparent', border: '1px solid var(--gray-border)',
            borderRadius: 8, color: 'var(--text-muted)', cursor: 'pointer', fontSize: 13,
          }}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {/* ── Tabs ─────────────────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 20, background: 'var(--white)', border: '1px solid var(--gray-border)', borderRadius: 10, padding: 4, width: 'fit-content' }}>
        <button style={TAB_STYLE('gallery')} onClick={() => { setActiveTab('gallery'); fetchGallery(1); }}>
          <Image size={14} style={{ display: 'inline', marginRight: 6 }} />Gallery
        </button>
        <button style={TAB_STYLE('orphans')} onClick={() => setActiveTab('orphans')}>
          <FileSearch size={14} style={{ display: 'inline', marginRight: 6 }} />Orphan Sweeper
        </button>
        <button style={TAB_STYLE('audit')} onClick={() => setActiveTab('audit')}>
          <ClipboardList size={14} style={{ display: 'inline', marginRight: 6 }} />Audit Log
        </button>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          GALLERY TAB
         ══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'gallery' && (
        <>
          {/* Filter bar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16, alignItems: 'center' }}>
            <div style={{ position: 'relative' }}>
              <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: 12, top: 10 }} />
              <input
                type="text"
                placeholder="Search name..."
                value={gallerySearch}
                onChange={e => setGallerySearch(e.target.value)}
                style={{ padding: '8px 12px 8px 32px', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, color: 'var(--gray)', fontSize: 13, width: 200 }}
              />
            </div>
            <select value={galleryType} onChange={e => setGalleryType(e.target.value)}
              style={{ padding: '8px 12px', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, color: 'var(--gray)', fontSize: 13 }}>
              <option value="all">All Types</option>
              <option value="profile_pic">Profile Pictures</option>
              <option value="proof_image">Attendance Proofs</option>
            </select>
            <select value={gallerySort} onChange={e => setGallerySort(e.target.value)}
              style={{ padding: '8px 12px', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, color: 'var(--gray)', fontSize: 13 }}>
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="active_first">Active SAs First</option>
              <option value="archived_first">Archived SAs First</option>
            </select>
            <select value={galleryStatus} onChange={e => setGalleryStatus(e.target.value)}
              style={{ padding: '8px 12px', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, color: 'var(--gray)', fontSize: 13 }}>
              <option value="all">All Status</option>
              <option value="active">Active SAs</option>
              <option value="archived">Archived SAs</option>
            </select>
            <span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: 13 }}>{galleryTotal} image{galleryTotal !== 1 ? 's' : ''}</span>
          </div>

          {/* Grid */}
          {galleryLoading && galleryPage === 1 ? (
            <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
              <Loader2 size={28} style={{ animation: 'spin 0.8s linear infinite' }} />
            </div>
          ) : gallery.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 64, color: 'var(--text-muted)', background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: 12 }}>
              <Image size={32} style={{ marginBottom: 10, opacity: 0.3 }} />
              <div>No images found.</div>
            </div>
          ) : (
            <div>
              {/* Grouped Rendering */}
              {Object.entries(
                gallery.reduce((acc, item) => {
                  let group = 'Profile Pictures (date unknown)';
                  if (item.uploaded_at) {
                    const d = new Date(item.uploaded_at);
                    group = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
                  }
                  if (!acc[group]) acc[group] = [];
                  acc[group].push(item);
                  return acc;
                }, {})
              ).map(([dateLabel, items]) => (
                <div key={dateLabel} style={{ marginBottom: 24 }}>
                  <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--gray)', marginBottom: 12, borderBottom: '1px solid var(--text)', paddingBottom: 6 }}>
                    {dateLabel}
                  </h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 6 }}>
                    {items.map(item => (
                      <ImageCard key={`${item.type}-${item.id}`} item={item}
                        onDelete={setDeleteTarget} onExpand={setLightboxItem} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Load More Pagination */}
          {galleryPage < galleryPages && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 24 }}>
              <button
                onClick={() => fetchGallery(galleryPage + 1, true)}
                disabled={galleryLoading}
                style={{
                  padding: '8px 24px', borderRadius: 8, border: '1px solid #cbd5e1', cursor: 'pointer', fontSize: 14,
                  background: '#ffffff', color: 'var(--gray)', display: 'flex', alignItems: 'center', gap: 8,
                  boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                }}
              >
                {galleryLoading && <Loader2 size={14} style={{ animation: 'spin 0.8s linear infinite' }} />}
                Load More
              </button>
            </div>
          )}

          {/* Bulk Cleanup Panel */}
          <div style={{ marginTop: 28, background: 'var(--white)', border: '1px solid var(--gray-border)', borderRadius: 12 }}>
            <button
              onClick={() => setBulkOpen(o => !o)}
              style={{ width: '100%', padding: '14px 20px', background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Trash2 size={15} color="#f59e0b" /> Bulk Cleanup — Attendance Proofs
              </span>
              {bulkOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {bulkOpen && (
              <div style={{ padding: '0 20px 20px', borderTop: '1px solid var(--gray-border)' }}>
                <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 14, marginBottom: 14 }}>
                  Delete all manual attendance proof images older than the selected window. The attendance records themselves are <strong style={{ color: '#22c55e' }}>never deleted</strong>.
                </p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <select value={bulkDays} onChange={e => { setBulkDays(Number(e.target.value)); setBulkPreview(null); }}
                    style={{ padding: '7px 12px', background: 'var(--gray)', border: '1px solid var(--gray-border)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }}>
                    <option value={30}>Older than 30 days</option>
                    <option value={60}>Older than 60 days</option>
                    <option value={90}>Older than 90 days</option>
                    <option value={180}>Older than 180 days</option>
                  </select>
                  <button onClick={handleBulkPreview} disabled={bulkLoading} style={{
                    padding: '7px 16px', background: 'var(--gray-border)', border: 'none', borderRadius: 8,
                    color: 'var(--text)', cursor: 'pointer', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
                  }}>
                    {bulkLoading ? <Loader2 size={13} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Search size={13} />}
                    Preview
                  </button>
                  {bulkPreview && (
                    <>
                      <span style={{
                        padding: '5px 12px', background: '#f59e0b22', border: '1px solid #f59e0b44',
                        borderRadius: 20, color: '#f59e0b', fontSize: 13, fontWeight: 600,
                      }}>
                        {bulkPreview.count} image{bulkPreview.count !== 1 ? 's' : ''} will be deleted
                      </span>
                      {bulkPreview.count > 0 && (
                        <button onClick={handleBulkConfirm} disabled={bulkLoading} style={{
                          padding: '7px 16px', background: '#ef4444', border: 'none', borderRadius: 8,
                          color: 'white', cursor: 'pointer', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
                        }}>
                          {bulkLoading ? <Loader2 size={13} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Trash2 size={13} />}
                          Confirm & Delete {bulkPreview.count}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          ORPHAN SWEEPER TAB
         ══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'orphans' && (
        <div style={{ background: 'var(--white)', border: '1px solid var(--gray-border)', borderRadius: 12, padding: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>Orphan Sweeper</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Finds files on Cloudinary that have no matching database record — failed uploads, cancelled sessions.
                Scans all pages of Cloudinary results (cursor-paginated) before reporting.
              </div>
            </div>
            <button onClick={handleOrphanScan} disabled={orphanLoading} style={{
              padding: '9px 20px', background: 'var(--navy)', border: 'none', borderRadius: 9,
              color: 'white', cursor: orphanLoading ? 'not-allowed' : 'pointer', fontSize: 14,
              display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0,
            }}>
              {orphanLoading ? <Loader2 size={16} style={{ animation: 'spin 0.8s linear infinite' }} /> : <FileSearch size={16} />}
              {orphanLoading ? 'Scanning…' : 'Scan for Orphans'}
            </button>
          </div>

          {orphans === null && !orphanLoading && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)', fontSize: 13 }}>
              Run a scan to check for orphaned files.
            </div>
          )}

          {orphans && orphans.count === 0 && (
            <div style={{ textAlign: 'center', padding: 40, color: '#22c55e', fontSize: 14 }}>
              ✓ No orphaned files found. Cloudinary is clean.
            </div>
          )}

          {orphans && orphans.count > 0 && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <span style={{ color: '#f59e0b', fontWeight: 600, fontSize: 14 }}>
                  {orphans.count} orphan{orphans.count !== 1 ? 's' : ''} found · {fmtBytes(orphans.total_bytes)} total
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setSelectedOrphans(new Set(orphans.orphans.map(o => o.public_id)))}
                    style={{ padding: '6px 12px', background: 'transparent', border: '1px solid var(--gray-border)', borderRadius: 8, color: 'var(--text-muted)', cursor: 'pointer', fontSize: 13 }}>
                    Select All
                  </button>
                  <button onClick={() => setSelectedOrphans(new Set())}
                    style={{ padding: '6px 12px', background: 'transparent', border: '1px solid var(--gray-border)', borderRadius: 8, color: 'var(--text-muted)', cursor: 'pointer', fontSize: 13 }}>
                    Clear
                  </button>
                  {selectedOrphans.size > 0 && (
                    <button onClick={handleOrphanDelete} disabled={orphanDeleting} style={{
                      padding: '6px 14px', background: '#ef4444', border: 'none', borderRadius: 8,
                      color: 'white', cursor: 'pointer', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
                    }}>
                      {orphanDeleting ? <Loader2 size={13} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Trash2 size={13} />}
                      Delete {selectedOrphans.size} selected
                    </button>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 400, overflowY: 'auto' }}>
                {orphans.orphans.map(o => (
                  <div key={o.public_id} style={{
                    display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px',
                    background: 'var(--gray)', borderRadius: 8,
                    border: selectedOrphans.has(o.public_id) ? '1px solid var(--navy)' : '1px solid var(--white)',
                  }}>
                    <input type="checkbox" checked={selectedOrphans.has(o.public_id)}
                      onChange={e => {
                        const next = new Set(selectedOrphans);
                        e.target.checked ? next.add(o.public_id) : next.delete(o.public_id);
                        setSelectedOrphans(next);
                      }}
                      style={{ width: 16, height: 16, accentColor: 'var(--navy)', cursor: 'pointer' }} />
                    <img src={o.url} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6 }} onError={e => e.target.style.display = 'none'} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {o.public_id}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{fmtBytes(o.bytes)} · {fmtDate(o.created_at)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          AUDIT LOG TAB
         ══════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'audit' && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              {auditTotal} total action{auditTotal !== 1 ? 's' : ''} logged
            </div>
            <button
              onClick={() => {
                const csv = auditRows.map(r => ({
                  Actor: r.actor_name, Action: r.action, Target: r.target_type,
                  Detail: JSON.stringify(r.detail), When: r.created_at,
                }));
                csvDownload(csv, 'storage_audit_log.csv');
              }}
              title="Exports current page only"
              style={{ padding: '7px 14px', background: 'transparent', border: '1px solid var(--gray-border)', borderRadius: 8, color: 'var(--text-muted)', cursor: 'pointer', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Download size={13} /> Export CSV <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>(current page only)</span>
            </button>
          </div>

          {auditLoading ? (
            <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
              <Loader2 size={28} style={{ animation: 'spin 0.8s linear infinite' }} />
            </div>
          ) : auditRows.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)', background: 'var(--white)', borderRadius: 12, fontSize: 14 }}>
              No deletions have been logged yet.
            </div>
          ) : (
            <div style={{ background: 'var(--white)', border: '1px solid var(--gray-border)', borderRadius: 12, overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: 'var(--gray)', fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    {['Actor', 'Action', 'Target', 'Detail', 'When'].map(h => (
                      <th key={h} style={{ padding: '10px 14px', textAlign: 'left', fontWeight: 600 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {auditRows.map((r, i) => (
                    <tr key={r.id} style={{ borderTop: '1px solid var(--white)', background: i % 2 === 0 ? 'transparent' : 'var(--gray)22' }}>
                      <td style={{ padding: '10px 14px', fontSize: 13, color: 'var(--text)' }}>{r.actor_name}</td>
                      <td style={{ padding: '10px 14px', fontSize: 12 }}>
                        <span style={{
                          padding: '2px 8px', borderRadius: 20, fontWeight: 600,
                          background: r.action.startsWith('BULK') ? '#f59e0b22' : '#ef444422',
                          color: r.action.startsWith('BULK') ? '#f59e0b' : '#ef4444',
                        }}>{r.action}</span>
                      </td>
                      <td style={{ padding: '10px 14px', fontSize: 13, color: 'var(--text-muted)' }}>{r.target_type}</td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--text-muted)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {r.detail?.sa_name || r.detail?.count !== undefined ? (r.detail.sa_name || `${r.detail.count} items`) : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{fmtDate(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Audit pagination */}
          {auditPages > 1 && (
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 16 }}>
              {Array.from({ length: auditPages }, (_, i) => i + 1).map(p => (
                <button key={p} onClick={() => fetchAudit(p)} style={{
                  padding: '6px 12px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 13,
                  background: p === auditPage ? 'var(--navy)' : 'var(--white)',
                  color: p === auditPage ? '#fff' : 'var(--text-muted)',
                }}>{p}</button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Lightbox / Delete modal */}
      <Lightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
      <DeleteModal
        item={deleteTarget}
        loading={deleteLoading}
        onConfirm={handleDeleteConfirm}
        onCancel={() => { setDeleteTarget(null); setDeleteError(''); }}
      />
      {deleteError && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          background: '#ef4444', color: 'white', padding: '10px 20px', borderRadius: 10, zIndex: 2000, fontSize: 14,
        }}>
          {deleteError}
        </div>
      )}
    </div>
  );
}
