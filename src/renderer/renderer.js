// WeRead Exporter - Renderer Process

let isSyncing = false;

function $(id) {
  return document.getElementById(id);
}

function addLogEntry(message, type) {
  type = type || 'info';
  const welcomeView = $('welcomeView');
  if (welcomeView) {
    welcomeView.style.display = 'none';
  }

  const logArea = $('logArea');
  const entry = document.createElement('div');
  entry.className = 'log-entry ' + type;

  const now = new Date();
  const timestamp = now.toLocaleTimeString('zh-CN', { hour12: false });

  entry.innerHTML =
    '<span class="timestamp">' + timestamp + '</span>' +
    '<span class="message">' + escapeHtml(message) + '</span>';

  logArea.appendChild(entry);
  logArea.scrollTop = logArea.scrollHeight;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function updateLoginUI(loggedIn, user) {
  const statusDot = $('statusDot');
  const userName = $('userName');
  const btnLogin = $('btnLogin');
  const btnLogout = $('btnLogout');

  if (loggedIn) {
    statusDot.classList.add('online');
    try {
      userName.textContent = decodeURIComponent(user) || '已登录';
    } catch (e) {
      userName.textContent = user || '已登录';
    }
    btnLogin.style.display = 'none';
    btnLogout.style.display = 'inline-flex';
  } else {
    statusDot.classList.remove('online');
    userName.textContent = '未登录';
    btnLogin.style.display = 'inline-flex';
    btnLogout.style.display = 'none';
  }
}

function setSyncingState(syncing) {
  isSyncing = syncing;
  var btnSync = $('btnSync');
  var btnForceSync = $('btnForceSync');
  btnSync.disabled = syncing;
  btnForceSync.disabled = syncing;

  var progressContainer = $('progressContainer');
  if (syncing) {
    progressContainer.classList.add('active');
  } else {
    setTimeout(function () {
      progressContainer.classList.remove('active');
    }, 3000);
  }
}

// --- Handlers ---

async function handleLogin() {
  await window.wereadAPI.login();
  addLogEntry('正在打开登录窗口，请扫码登录...');
}

async function handleLogout() {
  await window.wereadAPI.logout();
  updateLoginUI(false, '');
  addLogEntry('已退出登录');
}

async function handleSelectFolder() {
  var result = await window.wereadAPI.selectFolder();
  if (result.path) {
    $('folderPath').textContent = result.path;
    $('statusText').textContent = '保存目录: ' + result.path;
    addLogEntry('保存目录已设置: ' + result.path);
  }
}

function handleOpenFolder() {
  window.wereadAPI.openFolder();
}

async function handleSync(force) {
  if (isSyncing) return;
  setSyncingState(true);

  var mode = force ? '全量' : '增量';
  addLogEntry('开始' + mode + '同步...');

  try {
    var result = await window.wereadAPI.sync(force);
    if (result.error) {
      addLogEntry(result.error, 'error');
    } else {
      addLogEntry(
        '同步完成! 共 ' + result.total + ' 本书，本次更新 ' + result.updated + ' 本，耗时 ' + result.timeSeconds + ' 秒',
        'success'
      );
    }
  } catch (e) {
    addLogEntry('同步出错: ' + e.message, 'error');
  } finally {
    setSyncingState(false);
  }
}

function toggleSettings() {
  var panel = $('settingsPanel');
  panel.classList.toggle('open');
}

async function updateSetting(key, value) {
  await window.wereadAPI.setSetting(key, value);
}

// --- Initialization ---

async function init() {
  // Bind button event listeners
  $('btnLogin').addEventListener('click', handleLogin);
  $('btnLogout').addEventListener('click', handleLogout);
  $('folderDisplay').addEventListener('click', handleSelectFolder);
  $('btnSettings').addEventListener('click', toggleSettings);
  $('btnOpenFolder').addEventListener('click', handleOpenFolder);
  $('btnForceSync').addEventListener('click', function () { handleSync(true); });
  $('btnSync').addEventListener('click', function () { handleSync(false); });

  // Bind settings event listeners
  $('settingFileNameType').addEventListener('change', function () { updateSetting('fileNameType', this.value); });
  $('settingSubFolderType').addEventListener('change', function () { updateSetting('subFolderType', this.value); });
  $('settingNoteCountLimit').addEventListener('change', function () { updateSetting('noteCountLimit', parseInt(this.value)); });
  $('settingSaveArticle').addEventListener('change', function () { updateSetting('saveArticleToggle', this.checked); });
  $('settingSaveReadingInfo').addEventListener('change', function () { updateSetting('saveReadingInfoToggle', this.checked); });
  $('settingTrimBlocks').addEventListener('change', function () { updateSetting('trimBlocks', this.checked); });

  var status = await window.wereadAPI.getLoginStatus();
  updateLoginUI(status.loggedIn, status.user);

  var settings = await window.wereadAPI.getSettings();
  if (settings.noteLocation) {
    $('folderPath').textContent = settings.noteLocation;
  }

  $('settingFileNameType').value = settings.fileNameType || 'BOOK_NAME';
  $('settingSubFolderType').value = settings.subFolderType || '-1';
  $('settingNoteCountLimit').value = String(settings.noteCountLimit != null ? settings.noteCountLimit : -1);
  $('settingSaveArticle').checked = settings.saveArticleToggle !== false;
  $('settingSaveReadingInfo').checked = settings.saveReadingInfoToggle !== false;
  $('settingTrimBlocks').checked = settings.trimBlocks === true;

  window.wereadAPI.onLoginStatus(function (data) {
    updateLoginUI(data.loggedIn, data.user);
    if (data.loggedIn) {
      try {
        addLogEntry('登录成功: ' + decodeURIComponent(data.user), 'success');
      } catch (e) {
        addLogEntry('登录成功: ' + data.user, 'success');
      }
    }
  });

  window.wereadAPI.onSyncProgress(function (data) {
    if (data.message) {
      addLogEntry(data.message);
    }
    if (data.progress !== undefined) {
      var progressBar = $('progressBar');
      var progressText = $('progressText');
      progressBar.style.width = data.progress + '%';
      progressText.textContent = Math.round(data.progress) + '%';
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
