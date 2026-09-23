'use strict';

/**
 * Turns the IT ticket log into a real Excel workbook.
 *
 * Two sheets: one row per ticket, and one row per activity-log entry keyed by
 * ticket ID, so the log can be pivoted and filtered rather than buried inside a
 * cell. Everything happens in the main process — the page itself never touches
 * the filesystem.
 */

const { app, dialog, ipcMain, shell, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const xlsx = require('./xlsx');

const TICKET_COLUMNS = [
  { header: 'Ticket ID', width: 13, key: 'id' },
  { header: 'Issue', width: 46, key: 'title' },
  { header: 'Reported by', width: 22, key: 'reporter' },
  { header: 'Category', width: 13, key: 'cat' },
  { header: 'Priority', width: 11, key: 'priority' },
  { header: 'Status', width: 15, key: 'status' },
  { header: 'Logged', width: 18, key: 'created' },
  { header: 'Last updated', width: 18, key: 'updated' },
  { header: 'Resolved', width: 18, key: 'resolved' },
  { header: 'Log entries', width: 12, key: 'entries' },
  { header: 'Details', width: 60, key: 'desc' }
];

const LOG_COLUMNS = [
  { header: 'Ticket ID', width: 13, key: 'id' },
  { header: 'Issue', width: 46, key: 'title' },
  { header: 'When', width: 18, key: 'when' },
  { header: 'Log entry', width: 80, key: 'text' }
];

function rowsFor(columns, records) {
  return (records || []).map((r) => columns.map((c) => {
    const v = r && r[c.key];
    if (typeof v === 'number') return v;
    return v === null || v === undefined ? '' : String(v);
  }));
}

function suggestedName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `IT tickets ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.xlsx`;
}

async function exportTickets(win, payload) {
  const tickets = (payload && payload.tickets) || [];
  const log = (payload && payload.log) || [];
  if (!tickets.length) return { ok: false, error: 'There are no tickets to export.' };

  const { canceled, filePath } = await dialog.showSaveDialog(win || BrowserWindow.getFocusedWindow(), {
    title: 'Export IT tickets',
    defaultPath: path.join(app.getPath('documents'), suggestedName()),
    filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }]
  });
  if (canceled || !filePath) return { ok: false, cancelled: true };

  try {
    const book = xlsx.build([
      { name: 'Tickets', columns: TICKET_COLUMNS, rows: rowsFor(TICKET_COLUMNS, tickets) },
      { name: 'Activity log', columns: LOG_COLUMNS, rows: rowsFor(LOG_COLUMNS, log) }
    ]);
    fs.writeFileSync(filePath, book);
    return { ok: true, file: path.basename(filePath), path: filePath, tickets: tickets.length, entries: log.length };
  } catch (err) {
    console.error('[daily-dashboard] ticket export failed:', err);
    const reason = err && err.code === 'EBUSY'
      ? 'That file is open in Excel. Close it, or choose another name.'
      : (err && err.message) || String(err);
    return { ok: false, error: reason };
  }
}

function registerTicketIpc(getWindow) {
  ipcMain.handle('dd:export-tickets', async (_event, payload) => {
    const result = await exportTickets(getWindow(), payload);
    // Reveal it so the file is one click away rather than lost in a folder.
    if (result.ok && result.path) shell.showItemInFolder(result.path);
    return result;
  });
}

module.exports = { registerTicketIpc, exportTickets, TICKET_COLUMNS, LOG_COLUMNS, rowsFor };
