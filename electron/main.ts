import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'node:path';
import { analyzeWorkspace, executePlanLive, undoLastRun } from '../src/engine/organizerEngine';
import type { OrganizeOptions } from '../src/engine/organizerEngine';
import type { Plan } from '../src/types';
import { executeWithConfirmation } from '../src/engine/executionRequest';

let win: BrowserWindow | null = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 650,
    title: 'NEXUS File Organizer',
    backgroundColor: '#06090e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

ipcMain.handle('dialog:openDirectory', async () => {
  if (!win) return null;
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
  });
  if (canceled || filePaths.length === 0) return null;
  return filePaths[0];
});

ipcMain.handle('analyze:run', async (_event, request: {
  sources: string[];
  destination: string;
  rules: Record<string, string>;
  options: OrganizeOptions;
}) => {
  return analyzeWorkspace(
    request.sources,
    request.destination,
    request.rules,
    request.options,
    (message) => {
      if (win && !win.isDestroyed()) win.webContents.send('analyze:progress', message);
    },
  );
});

ipcMain.handle('execute:run', async (_event, request: {
  plan: Plan;
  undoDir: string;
  dryRun: boolean;
}) => {
  return executeWithConfirmation(request.dryRun, async () => {
    if (!win || win.isDestroyed()) return false;
    const choice = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Execute', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Execute plan',
      message: 'This will move files and quarantine duplicate or enabled zero-byte findings. Unreadable files stay in place.',
      detail: 'Dry Run is off. Review the plan carefully. Undo Last Run can restore completed moves and quarantines.',
    });
    return choice.response === 0;
  }, () => executePlanLive(
    request.plan,
    request.undoDir,
    (current, total, label) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('execute:progress', { current, total, label: label ?? '' });
      }
    },
    request.dryRun,
  ));
});

ipcMain.handle('execute:undo', async (_event, manifestPath: string) => {
  return undoLastRun(manifestPath);
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
