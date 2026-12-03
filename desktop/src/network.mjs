import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';

// Standard process proxy settings, without exposing credentials to renderer/logs.
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy) {
  setGlobalDispatcher(new EnvHttpProxyAgent());
}
