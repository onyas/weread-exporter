import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('wereadAPI', {
	getLoginStatus: () => ipcRenderer.invoke('get-login-status'),
	login: () => ipcRenderer.invoke('login'),
	logout: () => ipcRenderer.invoke('logout'),
	getSettings: () => ipcRenderer.invoke('get-settings'),
	setSetting: (key: string, value: any) => ipcRenderer.invoke('set-setting', key, value),
	selectFolder: () => ipcRenderer.invoke('select-folder'),
	sync: (force: boolean) => ipcRenderer.invoke('sync', force),
	openFolder: () => ipcRenderer.invoke('open-folder'),
	onLoginStatus: (callback: (data: any) => void) => {
		ipcRenderer.on('login-status', (_event, data) => callback(data));
	},
	onSyncProgress: (callback: (data: any) => void) => {
		ipcRenderer.on('sync-progress', (_event, data) => callback(data));
	}
});
