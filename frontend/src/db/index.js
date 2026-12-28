import { openDB } from 'idb';

const DB_NAME = 'dtr-system';
const DB_VERSION = 1;

export const initDB = () =>
  openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('employees')) {
        const empStore = db.createObjectStore('employees', { keyPath: 'id', autoIncrement: true });
        empStore.createIndex('name', 'name');
      }
      if (!db.objectStoreNames.contains('batches')) {
        const batchStore = db.createObjectStore('batches', { keyPath: 'id', autoIncrement: true });
        batchStore.createIndex('label', 'label');
      }
      if (!db.objectStoreNames.contains('syncQueue')) {
        db.createObjectStore('syncQueue', { keyPath: 'id', autoIncrement: true });
      }
    },
  });

// ---- Employees ----
export async function getAllEmployees() {
  const db = await initDB();
  return db.getAll('employees');
}
export async function addEmployee(emp) {
  const db = await initDB();
  const id = await db.add('employees', { ...emp, synced: false, createdAt: Date.now() });
  if (emp.replacedEmployeeId || emp.replacedLocalId) {
    const oldEmpId = Number(emp.replacedEmployeeId || emp.replacedLocalId);
    const oldEmp = await db.get('employees', oldEmpId);
    if (oldEmp) {
      await db.put('employees', { ...oldEmp, is_active: false, synced: false });
    }
    await addToSyncQueue({ 
      action: 'REPLACE_EMPLOYEE', 
      payload: { ...emp, localId: id, replaced_employee_id: emp.replacedEmployeeId, replaced_local_id: emp.replacedLocalId } 
    });
  } else {
    await addToSyncQueue({ action: 'CREATE_EMPLOYEE', payload: { ...emp, localId: id } });
  }
  
  return id;
}
// Records seeded from the server keep their real primary key in `server_id`
// so queued offline changes hit the right row (see sync_view on the backend).
function serverIdOf(record) {
  return record?.server_id ?? null;
}

export async function updateEmployee(emp) {
  const db = await initDB();
  const existing = await db.get('employees', emp.id);
  const updated = existing ? { ...existing, ...emp, synced: false } : { ...emp, synced: false };
  await db.put('employees', updated);
  await addToSyncQueue({ action: 'UPDATE_EMPLOYEE', payload: { ...emp, server_id: serverIdOf(existing) } });
}
// Archive offline: keep the record (marked archived) and queue an archive,
// never a permanent delete.
export async function archiveEmployee(id, endDate) {
  const db = await initDB();
  const existing = await db.get('employees', id);
  if (existing) await db.put('employees', { ...existing, is_active: false, end_date: endDate || '', synced: false });
  await addToSyncQueue({ action: 'ARCHIVE_EMPLOYEE', payload: { id, server_id: serverIdOf(existing), end_date: endDate || null } });
}
export async function restoreEmployee(id) {
  const db = await initDB();
  const existing = await db.get('employees', id);
  if (existing) await db.put('employees', { ...existing, is_active: true, end_date: '', synced: false });
  await addToSyncQueue({ action: 'RESTORE_EMPLOYEE', payload: { id, server_id: serverIdOf(existing) } });
}
export async function deleteEmployee(id) {
  const db = await initDB();
  const existing = await db.get('employees', id);
  await db.delete('employees', id);
  await addToSyncQueue({ action: 'DELETE_EMPLOYEE', payload: { id, server_id: serverIdOf(existing) } });
}

// ---- Batches ----
export async function getAllBatches() {
  const db = await initDB();
  return db.getAll('batches');
}
export async function getBatch(id) {
  const db = await initDB();
  return db.get('batches', id);
}
export async function saveBatch(batch) {
  const db = await initDB();
  const id = await db.add('batches', { ...batch, synced: false, createdAt: Date.now() });
  await addToSyncQueue({ action: 'CREATE_BATCH', payload: { ...batch, localId: id } });
  return id;
}
export async function updateBatch(batch) {
  const db = await initDB();
  await db.put('batches', { ...batch, synced: false });
  await addToSyncQueue({ action: 'UPDATE_BATCH', payload: batch });
}

// ---- Sync Queue ----
export async function addToSyncQueue(item) {
  const db = await initDB();
  await db.add('syncQueue', { ...item, createdAt: Date.now() });
}
export async function getSyncQueue() {
  const db = await initDB();
  return db.getAll('syncQueue');
}
export async function clearSyncItem(id) {
  const db = await initDB();
  await db.delete('syncQueue', id);
}

// ---- Seed from server (wipes local store, repopulates with server data) ----
export async function seedEmployees(list) {
  const db = await initDB();
  const tx = db.transaction('employees', 'readwrite');
  const existingAll = await tx.store.getAll();
  const existingMap = new Map(existingAll.map(e => [e.id, e]));
  await tx.store.clear();
  for (const emp of list) {
    const existing = existingMap.get(emp.id);
    let finalHasQr = emp.has_qr_code;
    if (existing && existing.has_qr_code && !emp.has_qr_code) {
      finalHasQr = true;
    }
    await tx.store.put({
      id: emp.id,
      server_id: emp.id,
      name: emp.name,
      duty: emp.duty,
      office: emp.office || '',
      start: emp.start_date || '',
      end_date: emp.end_date || '',
      is_active: emp.is_active !== false,
      role: emp.role,
      username: emp.username,
      profile_pic: emp.profile_pic,
      has_qr_code: finalHasQr,
      synced: true,
      createdAt: new Date(emp.created_at).getTime(),
    });
  }
  await tx.done;
}

export async function seedBatches(list) {
  const db = await initDB();
  const tx = db.transaction('batches', 'readwrite');
  await tx.store.clear();
  for (const batch of list) {
    await tx.store.put({
      id: batch.id,
      label: batch.label,
      month: batch.month,
      year: batch.year,
      cutoff: batch.cutoff,
      employees: batch.employees,
      synced: true,
      createdAt: new Date(batch.created_at).getTime(),
    });
  }
  await tx.done;
}
