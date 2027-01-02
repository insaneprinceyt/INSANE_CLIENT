const { contextBridge, ipcRenderer } = require('electron');
const actions = new Set(['state', 'versions', 'fabricLoaders', 'createInstance', 'installPreset', 'selectInstance', 'renameInstance', 'deleteInstance', 'launch', 'stopGame', 'addLocalAccount', 'loginEly', 'loginMicrosoft', 'cancelLogin', 'selectAccount', 'removeAccount', 'searchContent', 'contentVersions', 'installContent', 'listContent', 'toggleContent', 'removeContent', 'importContent', 'friendsStatus', 'installFriends', 'saveSettings', 'chooseJava', 'openFolder', 'authorizeDiscord', 'unlinkDiscord', 'cancelDiscord', 'discordPresence', 'openDiscord', 'openProject', 'appInfo', 'checkLauncherUpdate']);
contextBridge.exposeInMainWorld('insane', Object.freeze({
  request(action, payload = {}) {
    if (!actions.has(action)) return Promise.reject(new Error('Unknown launcher action.'));
    return ipcRenderer.invoke('insane:request', action, payload).then(result => {
      if (!result?.ok) throw new Error(result?.error || 'The action could not be completed.');
      return result.value;
    });
  },
  onEvent(handler) {
    if (typeof handler !== 'function') throw new TypeError('Event handler must be a function.');
    const listener = (_event, data) => handler(data);
    ipcRenderer.on('insane:event', listener);
    return () => ipcRenderer.removeListener('insane:event', listener);
  }
}));
