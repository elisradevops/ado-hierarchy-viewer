import request from 'supertest';
import https from 'https';
import { AxiosError } from 'axios';
import { Writable } from 'stream';
import winston from 'winston';
import { createApp } from '../app';
import { logger } from '../utils/logger';
import { AdoClient } from '../services/AdoClient';

const ORG = 'https://ado.example.com';
const headers = (token: string, orgUrl = ORG) => ({ 'x-ado-org-url': orgUrl, 'x-ado-pat': token });

describe('security', () => {
  beforeEach(() => (process.env.ADO_ALLOWED_ORG_URLS = ORG));
  afterEach(() => jest.restoreAllMocks());

  it('refuses a server that is not listed, without calling it', async () => {
    const get = jest.spyOn(AdoClient.prototype, 'get').mockResolvedValue({ value: [] });
    for (const url of ['https://evil.example', 'http://ado.example.com', 'https://ado.example.com@evil.example']) {
      const res = await request(createApp()).get('/api/projects').set(headers('t', url));
      expect(res.status).toBe(403);
    }
    process.env.ADO_ALLOWED_ORG_URLS = '';
    expect((await request(createApp()).get('/api/projects').set(headers('t'))).status).toBe(403);
    expect(get).not.toHaveBeenCalled();
  });

  it('does not give one caller what was cached for another', async () => {
    const get = jest.spyOn(AdoClient.prototype, 'get').mockResolvedValue({ value: [{ id: '1', name: 'secret project' }] });
    const app = createApp();
    await request(app).get('/api/projects').set(headers('first-token'));
    await request(app).get('/api/projects').set(headers('first-token'));
    expect(get).toHaveBeenCalledTimes(1);
    get.mockRejectedValue(new Error('401'));
    const other = await request(app).get('/api/projects').set(headers('second-token'));
    expect(get).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(other.body)).not.toContain('secret project');
  });

  it('keeps tokens out of the request log', async () => {
    jest.spyOn(AdoClient.prototype, 'get').mockResolvedValue({ value: [] });
    let written = '';
    const capture = new winston.transports.Stream({
      stream: new Writable({ write: (chunk, _enc, done) => { written += String(chunk); done(); } }),
      format: winston.format.json(),
    });
    logger.add(capture);
    await request(createApp()).get('/api/projects').set(headers('super-secret-pat'));
    logger.remove(capture);
    expect(written).toContain('/api/projects');
    expect(written).not.toContain('super-secret-pat');
  });

  it('removes tokens from a failed call before anyone can log it', async () => {
    const client = new AdoClient('super-secret-pat');
    const instance = (client as any).axiosInstance;
    instance.defaults.adapter = async (config: any) => {
      const response = { status: 401, data: {}, headers: {}, config, statusText: '' };
      throw new AxiosError('refused', 'ERR', config, { _header: 'Authorization: super-secret-pat' }, response as any);
    };
    const error: any = await client.get(`${ORG}/_apis/projects`).catch((e) => e as any);
    expect(error.response.status).toBe(401);
    expect(JSON.stringify([error.config, error.request, error.response, error])).not.toContain('super-secret-pat');
  });

  it('checks the server certificate and does not follow redirects', () => {
    const { defaults } = (new AdoClient('t') as any).axiosInstance;
    expect((defaults.httpsAgent as https.Agent & { options: https.AgentOptions }).options.rejectUnauthorized).not.toBe(false);
    expect(defaults.maxRedirects).toBe(0);
  });
});
