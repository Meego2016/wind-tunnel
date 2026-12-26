'use strict';

const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');

const APP_ID = 'com.meego2016.windtunnel';

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 820,
    minHeight: 600,
    center: true,
    show: false,
    title: '风洞实验室',
    backgroundColor: '#070c12',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'www', 'assets', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', function () { win.show(); });
  win.webContents.setWindowOpenHandler(function ({ url }) {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', function (event) { event.preventDefault(); });
  win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
}

app.setAppUserModelId(APP_ID);
app.whenReady().then(function () {
  createWindow();
  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
