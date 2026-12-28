import { useState, useEffect, useCallback, useRef } from 'react';
import { AlertTriangle, ClipboardList, Download, FileSearch, Image, ImageOff, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { Dialog, PageHero, Tabs } from '../components/PageKit';
import { Loading, Skel, SkelTable } from '../components/Skeleton';
import Toast from '../components/Toast';
import './Pages.css';

const API = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const ACTION_LABEL = { BULK_CLEANUP: 'Bulk cleanup', DELETE_ORPHAN: 'Deleted unused files' };
const actionLabel = a => ACTION_LABEL[a] || a.charAt(0) + a.slice(1).toLowerCase().replace(/_/g, ' ');
const typeLabel = t => (t === 'proof_image' ? 'Attendance proof' : 'Profile photo');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function fmtBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return `${bytes.toFixed(1)} ${units[i]}`;
}
function fmtDate(iso, withTime = false) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('en-PH', {
    year: 'numeric', month: 'short', day: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  });
}
function csvDownload(rows, filename) {
  if (!rows.length) return;
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const keys = Object.keys(rows[0]);
  const lines = [keys.join(','), ...rows.map(r => keys.map(k => cell(r[k])).join(','))];
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function UsageCard({ usage, loading, failed, onRefresh }) {
  if (!usage && loading) {
    return (
      <section className="card">
        <Loading label="Loading storage use" className="st-usage">
          {[0, 1, 2, 3].map(i => <div key={i}><Skel w="60%" h={12} /><Skel w={i ? '45%' : '100%'} h={i ? 22 : 10} style={{ marginTop: 8 }} /></div>)}
        </Loading>
      </section>
    );
  }
  if (!usage) {
    return (
      <div className="card gen-note-row">
        <span className="pg-muted">{failed ? 'Storage use could not be loaded from Cloudinary.' : ''}</span>
        <button type="button" className="btn btn-outline" onClick={onRefresh}><RefreshCw size={15} /> Try again</button>
      </div>
    );
  }
  const { used = 0, limit = 0 } = usage.credits || {};
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const color = pct >= 90 ? '#b42318' : pct >= 70 ? '#e08a00' : '#1b7f3b';
  return (
    <section className="card">
      <dl className="st-usage">
        <div>
          <dt>Cloudinary plan used this month</dt>
          <div className="st-meter"><span style={{ width: `${pct}%`, background: color }} /></div>
          <dd style={{ fontSize: 14 }}>{used.toFixed(2)} of {limit} credits ({pct.toFixed(1)}%){pct >= 90 ? ', almost full' : ''}</dd>
        </div>
        <div><dt>Files</dt><dd>{(usage.resources || 0).toLocaleString()}</dd></div>
        <div><dt>Storage</dt><dd>{fmtBytes(usage.storage?.usage_bytes)}</dd></div>
        <div><dt>Bandwidth</dt><dd>{fmtBytes(usage.bandwidth?.usage_bytes)}</dd></div>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-outline" onClick={onRefresh} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh</button>
        </div>
      </dl>
    </section>
  );
}

function ImageCard({ item, onDelete, onExpand }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="st-item">
      <button type="button" className="st-thumb" onClick={() => onExpand(item)} disabled={broken} aria-label={`View ${typeLabel(item.type).toLowerCase()} of ${item.owner_name}`}>
        {broken ? <><ImageOff size={22} /><br />File is missing</>
          : <img src={item.thumbnail_url || item.url} alt="" loading="lazy" onError={() => setBroken(true)} />}
      </button>
      <div className="st-meta">
        <div>
          <strong title={item.owner_name}>{item.owner_name}</strong>
          <span>{typeLabel(item.type)}{item.employee_is_active ? '' : ', archived'}</span>
        </div>
        <button type="button" className="pg-icon-btn danger" onClick={() => onDelete(item)} aria-label={`Delete ${typeLabel(item.type).toLowerCase()} of ${item.owner_name}`} title="Delete"><Trash2 size={15} /></button>
      </div>
    </div>
  );
}

function Lightbox({ item, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.focus();
    const esc = e => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="st-light" role="dialog" aria-modal="true" aria-label={`Photo of ${item.owner_name}`} onClick={onClose}>
      <img src={item.url} alt={`${typeLabel(item.type)} of ${item.owner_name}`} onClick={e => e.stopPropagation()} />
      <div><strong>{item.owner_name}</strong>, {typeLabel(item.type).toLowerCase()}{item.uploaded_at && `, ${fmtDate(item.uploaded_at)}`}</div>
      <button type="button" className="btn btn-outline" ref={ref} onClick={onClose}><X size={16} /> Close</button>
    </div>
  );
}

function DeleteDialog({ item, onConfirm, onCancel, loading, error }) {
  const [typed, setTyped] = useState('');
  const activeProfile = item.type === 'profile_pic' && item.employee_is_active;
  const ok = !activeProfile || typed.trim().toLowerCase() === item.owner_name.trim().toLowerCase();
  return (
    <Dialog title={`Delete ${typeLabel(item.type).toLowerCase()}`} icon={<AlertTriangle size={18} color="#b42318" />} busy={loading} onClose={onCancel}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={loading}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={() => onConfirm(item, activeProfile ? typed : null)} disabled={!ok || loading}>{loading ? 'Deleting…' : 'Delete photo'}</button>
        </>
      )}>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {item.type === 'proof_image'
        ? <p>This deletes the proof photo for <strong>{item.owner_name}</strong>’s manual entry on {fmtDate(item.uploaded_at)}. The attendance record stays.</p>
        : <p>This deletes <strong>{item.owner_name}</strong>’s profile photo. Their account and DTRs stay.</p>}
      {activeProfile && (
        <label className="form-group">
          <span className="form-label">They are still active. Type their full name to confirm.</span>
          <input className="form-input" placeholder={item.owner_name} value={typed} onChange={e => setTyped(e.target.value)} />
        </label>
      )}
    </Dialog>
  );
}

export default function DataManagement({ isOnline }) {
  const { authFetch } = useAuth();
  const [activeTab, setActiveTab] = useState('gallery'); // gallery | orphans | audit
  const [toast, setToast] = useState(null);
  const notify = useCallback((message, type = 'success') => setToast({ message, type, key: Date.now() }), []);

  const [usage, setUsage] = useState(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageFailed, setUsageFailed] = useState(false);

  // Gallery
  const [gallerySearch, setGallerySearch] = useState('');
  const [galleryType, setGalleryType] = useState('all');
  const [gallerySort, setGallerySort] = useState('newest');
  const [galleryStatus, setGalleryStatus] = useState('all');
  const [gallery, setGallery] = useState([]);
  const [galleryPage, setGalleryPage] = useState(1);
  const [galleryTotal, setGalleryTotal] = useState(0);
  const [galleryPages, setGalleryPages] = useState(1);
  const [galleryLoading, setGalleryLoading] = useState(true);
  const [galleryError, setGalleryError] = useState('');
  const galleryRun = useRef(0);
  const [lightboxItem, setLightboxItem] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Old proofs
  const [bulkDays, setBulkDays] = useState(90);
  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);

  // Unused files
  const [orphans, setOrphans] = useState(null);
  const [orphanLoading, setOrphanLoading] = useState(false);
  const [selectedOrphans, setSelectedOrphans] = useState(new Set());
  const [orphanConfirm, setOrphanConfirm] = useState(false);
  const [orphanDeleting, setOrphanDeleting] = useState(false);

  // Deletion history
  const [auditRows, setAuditRows] = useState([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPages, setAuditPages] = useState(1);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');

  // One place that turns any failure into a message people can read
  const request = useCallback(async (path, options) => {
    let res;
    try { res = await authFetch(`${API}${path}`, options); }
    catch { throw new Error('The server could not be reached. Check your connection and try again.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error || `The server refused this (HTTP ${res.status}).`);
    return data;
  }, [authFetch]);
  const send = (path, method, body) => request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const fetchUsage = useCallback(async () => {
    setUsageLoading(true); setUsageFailed(false);
    try { setUsage((await request('/storage/usage/')).cloudinary); } catch { setUsageFailed(true); }
    setUsageLoading(false);
  }, [request]);

  const fetchGallery = useCallback(async (page = 1, append = false) => {
    const run = ++galleryRun.current; // a slower, older search must not replace a newer one
    setGalleryLoading(true); setGalleryError('');
    try {
      const params = new URLSearchParams({ type: galleryType, sort: gallerySort, status: galleryStatus, page, search: gallerySearch });
      const data = await request(`/storage/gallery/?${params}`);
      if (run !== galleryRun.current) return;
      setGallery(prev => append ? [...prev, ...data.results] : data.results);
      setGalleryTotal(data.total);
      setGalleryPages(data.num_pages);
      setGalleryPage(page);
    } catch (e) { if (run === galleryRun.current) setGalleryError(e.message); }
    if (run === galleryRun.current) setGalleryLoading(false);
  }, [request, galleryType, gallerySort, galleryStatus, gallerySearch]);

  const fetchAudit = useCallback(async (page = 1) => {
    setAuditLoading(true); setAuditError('');
    try {
      const data = await request(`/storage/audit-log/?page=${page}&page_size=50`);
      setAuditRows(data.results);
      setAuditTotal(data.total);
      setAuditPages(data.num_pages);
      setAuditPage(page);
    } catch (e) { setAuditError(e.message); }
    setAuditLoading(false);
  }, [request]);

  useEffect(() => { fetchUsage(); }, [fetchUsage]);
  useEffect(() => {
    if (activeTab !== 'gallery') return;
    const t = setTimeout(() => fetchGallery(1, false), 300);
    return () => clearTimeout(t);
  }, [fetchGallery, activeTab]);
  useEffect(() => { if (activeTab === 'audit') fetchAudit(1); }, [activeTab, fetchAudit]);

  async function handleDeleteConfirm(item, confirmName) {
    setDeleteLoading(true); setDeleteError('');
    try {
      await send('/storage/gallery/delete/', 'DELETE', {
        type: item.type, id: item.id, ...(confirmName !== null ? { force: true, confirm_name: confirmName } : {}),
      });
      setDeleteTarget(null);
      // Remove it locally so the scroll position stays where it was
      setGallery(prev => prev.filter(x => x.id !== item.id || x.type !== item.type));
      setGalleryTotal(prev => Math.max(0, prev - 1));
      notify('Photo deleted.');
      fetchUsage();
    } catch (e) { setDeleteError(e.message); }
    setDeleteLoading(false);
  }

  async function handleBulkPreview() {
    setBulkLoading(true); setBulkPreview(null);
    try { setBulkPreview(await send('/storage/bulk-cleanup/', 'POST', { type: 'proof_image', older_than_days: bulkDays, dry_run: true })); }
    catch (e) { notify(e.message, 'error'); }
    setBulkLoading(false);
  }
  async function handleBulkConfirm() {
    setBulkLoading(true);
    try {
      const data = await send('/storage/bulk-cleanup/', 'POST', { type: 'proof_image', older_than_days: bulkDays, dry_run: false });
      notify(`${plural(data.deleted, 'proof photo')} deleted.`);
      fetchGallery(1);
      fetchUsage();
    } catch (e) { notify(e.message, 'error'); }
    setBulkPreview(null); setBulkConfirm(false); setBulkLoading(false);
  }

  async function handleOrphanScan() {
    setOrphanLoading(true); setOrphans(null); setSelectedOrphans(new Set());
    try { setOrphans((await request('/storage/orphans/')).orphans); }
    catch (e) { notify(e.message, 'error'); }
    setOrphanLoading(false);
  }
  async function handleOrphanDelete() {
    setOrphanDeleting(true);
    try {
      const data = await send('/storage/orphans/delete/', 'DELETE', { public_ids: [...selectedOrphans] });
      setOrphans(prev => prev.filter(o => !selectedOrphans.has(o.public_id)));
      setSelectedOrphans(new Set());
      notify(`${plural(data.deleted, 'unused file')} deleted.`);
      fetchUsage();
    } catch (e) { notify(e.message, 'error'); }
    setOrphanConfirm(false); setOrphanDeleting(false);
  }

  const groups = Object.entries(gallery.reduce((acc, item) => {
    const g = item.uploaded_at
      ? new Date(item.uploaded_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      : 'Date unknown';
    (acc[g] = acc[g] || []).push(item);
    return acc;
  }, {}));

  return (
    <div className="pg">
      <PageHero title="Data & storage" sub="Photos uploaded to the system: profile photos and proofs for manual attendance." />
      {!isOnline && <div className="alert alert-warning">You are offline. Storage can only be managed while online.</div>}
      <UsageCard usage={usage} loading={usageLoading} failed={usageFailed} onRefresh={fetchUsage} />

      <Tabs label="Storage" value={activeTab} onChange={setActiveTab} tabs={[
        { id: 'gallery', label: 'Photos', icon: <Image size={16} />, count: galleryTotal || null },
        { id: 'orphans', label: 'Clean up', icon: <FileSearch size={16} /> },
        { id: 'audit', label: 'Deletion history', icon: <ClipboardList size={16} /> },
      ]} />

      {activeTab === 'gallery' && (
        <>
          <div className="pg-toolbar">
            <div className="pg-search">
              <Search size={16} />
              <input type="search" className="form-input" placeholder="Search by name" aria-label="Search photos" value={gallerySearch} onChange={e => setGallerySearch(e.target.value)} />
            </div>
            <select className="form-select" aria-label="Type" value={galleryType} onChange={e => setGalleryType(e.target.value)}>
              <option value="all">All photos</option>
              <option value="profile_pic">Profile photos</option>
              <option value="proof_image">Attendance proofs</option>
            </select>
            <select className="form-select" aria-label="Employee status" value={galleryStatus} onChange={e => setGalleryStatus(e.target.value)}>
              <option value="all">Active and archived</option>
              <option value="active">Active employees</option>
              <option value="archived">Archived employees</option>
            </select>
            <select className="form-select" aria-label="Sort" value={gallerySort} onChange={e => setGallerySort(e.target.value)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="active_first">Active first</option>
              <option value="archived_first">Archived first</option>
            </select>
          </div>

          {galleryError ? (
            <div className="alert alert-danger">The photos could not be loaded. {galleryError} <button type="button" className="pg-link" onClick={() => fetchGallery(1)}>Try again</button></div>
          ) : galleryLoading && !gallery.length ? (
            (
            <div className="card">
              <Loading label="Loading photos" className="st-grid">
                {Array.from({ length: 12 }, (_, i) => (
                  <div className="st-item" key={i}><Skel h="auto" r={0} style={{ aspectRatio: '1' }} /><div style={{ padding: 10 }}><Skel w="75%" h={12} /><Skel w="45%" h={10} style={{ marginTop: 6 }} /></div></div>
                ))}
              </Loading>
            </div>
          )
          ) : !gallery.length ? (
            <div className="card empty-state">{gallerySearch || galleryType !== 'all' || galleryStatus !== 'all' ? 'No photos match. Clear the search or choose another filter.' : 'No photos have been uploaded yet.'}</div>
          ) : (
            <div className="card">
              {groups.map(([day, items]) => (
                <section key={day} className="st-group">
                  <h3 className="st-day">{day}</h3>
                  <div className="st-grid">
                    {items.map(item => <ImageCard key={`${item.type}-${item.id}`} item={item} onDelete={i => { setDeleteError(''); setDeleteTarget(i); }} onExpand={setLightboxItem} />)}
                  </div>
                </section>
              ))}
              {galleryPage < galleryPages && (
                <div style={{ textAlign: 'center', marginTop: 20 }}>
                  <button type="button" className="btn btn-outline" onClick={() => fetchGallery(galleryPage + 1, true)} disabled={galleryLoading}>
                    {galleryLoading && <Loader2 size={15} className="spin" />} Show more
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {activeTab === 'orphans' && (
        <>
          <section className="card">
            <h2 className="card-title">Old attendance proofs</h2>
            <p className="pg-card-sub">Delete proof photos of manual entries after a while. The attendance records are always kept.</p>
            <div className="pg-toolbar">
              <select className="form-select" aria-label="Age" value={bulkDays} onChange={e => { setBulkDays(Number(e.target.value)); setBulkPreview(null); }}>
                {[30, 60, 90, 180].map(d => <option key={d} value={d}>Older than {d} days</option>)}
              </select>
              <button type="button" className="btn btn-outline" onClick={handleBulkPreview} disabled={bulkLoading || !isOnline}>
                {bulkLoading ? <Loader2 size={15} className="spin" /> : <Search size={15} />} Check how many
              </button>
              {bulkPreview && (bulkPreview.count > 0
                ? <button type="button" className="btn btn-danger" onClick={() => setBulkConfirm(true)}><Trash2 size={15} /> Delete {plural(bulkPreview.count, 'photo')}</button>
                : <span className="pg-muted">None are that old.</span>)}
            </div>
          </section>

          <section className="card">
            <h2 className="card-title">Unused files</h2>
            <p className="pg-card-sub">Files on Cloudinary that no record uses any more, such as failed or cancelled uploads.</p>
            <div className="pg-toolbar">
              <button type="button" className="btn btn-outline" onClick={handleOrphanScan} disabled={orphanLoading || !isOnline}>
                {orphanLoading ? <Loader2 size={15} className="spin" /> : <FileSearch size={15} />}{orphanLoading ? 'Looking…' : orphans ? 'Look again' : 'Look for unused files'}
              </button>
              {orphans?.length > 0 && (
                <>
                  <span className="pg-muted">{plural(orphans.length, 'file')}, {fmtBytes(orphans.reduce((n, o) => n + (o.bytes || 0), 0))}</span>
                  <button type="button" className="btn btn-outline" onClick={() => setSelectedOrphans(selectedOrphans.size === orphans.length ? new Set() : new Set(orphans.map(o => o.public_id)))}>
                    {selectedOrphans.size === orphans.length ? 'Clear selection' : 'Select all'}
                  </button>
                  <button type="button" className="btn btn-danger" onClick={() => setOrphanConfirm(true)} disabled={!selectedOrphans.size}><Trash2 size={15} /> Delete {selectedOrphans.size || ''} selected</button>
                </>
              )}
              {orphans?.length === 0 && <span className="pg-muted">No unused files. Nothing to clean up.</span>}
            </div>
            {orphans?.length > 0 && (
              <ul className="ss-items" style={{ marginTop: 14 }}>
                {orphans.map(o => (
                  <li key={o.public_id}>
                    <label className="pg-check" style={{ flex: 1, alignItems: 'center', minWidth: 0 }}>
                      <input type="checkbox" checked={selectedOrphans.has(o.public_id)} onChange={e => {
                        const next = new Set(selectedOrphans);
                        e.target.checked ? next.add(o.public_id) : next.delete(o.public_id);
                        setSelectedOrphans(next);
                      }} />
                      <img src={o.url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} onError={e => { e.target.style.visibility = 'hidden'; }} />
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{o.public_id}<span className="pg-sub" style={{ display: 'block' }}>{fmtBytes(o.bytes)}, {fmtDate(o.created_at)}</span></span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {activeTab === 'audit' && (
        <section className="card">
          <div className="gen-note-row" style={{ marginBottom: 12 }}>
            <span className="pg-muted">{plural(auditTotal, 'deletion')} recorded</span>
            <button type="button" className="btn btn-outline" disabled={!auditRows.length} onClick={() => csvDownload(auditRows.map(r => ({
              Actor: r.actor_name, Action: r.action, Target: r.target_type, Detail: JSON.stringify(r.detail), When: r.created_at,
            })), 'storage_audit_log.csv')}><Download size={15} /> Export {auditPages > 1 ? 'this page' : ''} (CSV)</button>
          </div>
          {auditError ? <div className="alert alert-danger">The history could not be loaded. {auditError}</div>
            : auditLoading ? <SkelTable rows={6} cols={4} pad="13px 12px" label="Loading the history" />
              : auditRows.length === 0 ? <div className="empty-state">Nothing has been deleted yet.</div>
                : (
                  <div className="pg-table-wrap">
                    <table className="pg-table">
                      <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
                      <tbody>
                        {auditRows.map(r => (
                          <tr key={r.id}>
                            <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.created_at, true)}</td>
                            <td>{r.actor_name}</td>
                            <td>{actionLabel(r.action)}</td>
                            <td>{r.detail?.sa_name || (r.detail?.count !== undefined ? plural(r.detail.count, 'file') : '–')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
          {auditPages > 1 && (
            <div className="btn-row" style={{ alignItems: 'center', justifyContent: 'center' }}>
              <button type="button" className="btn btn-outline" onClick={() => fetchAudit(auditPage - 1)} disabled={auditPage <= 1 || auditLoading}>Previous</button>
              <span className="pg-muted">Page {auditPage} of {auditPages}</span>
              <button type="button" className="btn btn-outline" onClick={() => fetchAudit(auditPage + 1)} disabled={auditPage >= auditPages || auditLoading}>Next</button>
            </div>
          )}
        </section>
      )}

      {lightboxItem && <Lightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />}
      {deleteTarget && (
        <DeleteDialog item={deleteTarget} loading={deleteLoading} error={deleteError} onConfirm={handleDeleteConfirm} onCancel={() => setDeleteTarget(null)} />
      )}
      {(bulkConfirm || orphanConfirm) && (() => {
        const busy = bulkLoading || orphanDeleting;
        const close = () => { setBulkConfirm(false); setOrphanConfirm(false); };
        const what = bulkConfirm ? plural(bulkPreview?.count || 0, 'proof photo') : plural(selectedOrphans.size, 'unused file');
        return (
          <Dialog title={`Delete ${what}`} icon={<AlertTriangle size={18} color="#b42318" />} busy={busy} onClose={close}
            footer={(
              <>
                <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>Cancel</button>
                <button type="button" className="btn btn-danger" onClick={bulkConfirm ? handleBulkConfirm : handleOrphanDelete} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button>
              </>
            )}>
            <p>This cannot be undone.{bulkConfirm ? ' The attendance records themselves stay.' : ''}</p>
          </Dialog>
        );
      })()}
      {toast && <Toast key={toast.key} type={toast.type} message={toast.message} onClose={() => setToast(null)} />}
    </div>
  );
}
