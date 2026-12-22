import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SHA_PATTERN = /^[a-fA-F0-9]{40}$/;
const defaultSleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function failure(category, message) {
  const error = new Error(`[${category}] ${message}`);
  error.category = category;
  return error;
}

/** Read-only deployment freshness check. This does not inspect database state. */
export async function verifyMain({
  env = process.env,
  fetchImpl = globalThis.fetch,
  sleep = defaultSleep,
  timeoutMs = 10_000,
  maxRetries = 3,
} = {}) {
  const { GH_TOKEN: token, GITHUB_SHA: sha, GITHUB_REPOSITORY: repository } = env;
  if (!token || !token.trim()) throw failure('權限', '缺少 GH_TOKEN。');
  if (typeof sha !== 'string' || !SHA_PATTERN.test(sha)) throw failure('格式', 'GITHUB_SHA 必須為 40 位十六進位 commit SHA。');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? '')) {
    throw failure('格式', 'GITHUB_REPOSITORY 必須為 owner/repository。');
  }
  let apiUrl;
  try {
    apiUrl = new URL(env.GITHUB_API_URL || 'https://api.github.com');
  } catch {
    throw failure('格式', 'GITHUB_API_URL 無效。');
  }
  if (apiUrl.protocol !== 'https:' || apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
    throw failure('格式', 'GITHUB_API_URL 必須為不含帳密、查詢及片段的 HTTPS URL。');
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3 ||
      !Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 30_000) {
    throw failure('格式', '重試次數必須為 0–3，逾時必須介於 0 與 30000 毫秒。');
  }
  const endpoint = `${apiUrl.href.replace(/\/$/, '')}/repos/${repository}/git/ref/heads/main`;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    let data;
    let networkFailed = false;
    try {
      response = await fetchImpl(endpoint, {
        method: 'GET',
        redirect: 'error',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: controller.signal,
      });
      if (response.ok) {
        try {
          data = await response.json();
        } catch (error) {
          if (error instanceof SyntaxError) throw failure('格式', 'GitHub API 回傳無效 JSON。');
          throw error;
        }
      }
    } catch (error) {
      if (error?.category === '格式') throw error;
      networkFailed = true;
    } finally {
      clearTimeout(timer);
    }
    if (networkFailed) {
      if (attempt === maxRetries) throw failure('網路', 'GitHub API 網路連線失敗或逾時，已耗盡重試。');
      await sleep(Math.min(500 * (2 ** attempt), 2_000));
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw failure('權限', `GitHub API 拒絕存取（HTTP ${response.status}）。`);
    }
    if (response.status === 429 || (response.status >= 500 && response.status <= 599)) {
      if (attempt < maxRetries) {
        // Bound retries independently of untrusted Retry-After headers.
        await sleep(Math.min(500 * (2 ** attempt), 2_000));
        continue;
      }
      throw failure('API', `GitHub API 暫時失敗（HTTP ${response.status}），已耗盡重試。`);
    }
    if (!response.ok) throw failure('API', `GitHub API 請求失敗（HTTP ${response.status}）。`);
    if (data?.ref !== 'refs/heads/main' || data?.object?.type !== 'commit' ||
        typeof data?.object?.sha !== 'string' || !SHA_PATTERN.test(data.object.sha)) {
      throw failure('格式', 'GitHub main ref 必須指向有效的 40 位 commit SHA。');
    }
    const mainSha = data.object.sha.toLowerCase();
    return { state: mainSha === sha.toLowerCase() ? 'current' : 'stale', mainSha };
  }
  throw failure('API', '無法驗證 GitHub main ref。');
}

async function main() {
  let result;
  let error;
  try {
    result = await verifyMain();
    if (!process.env.GITHUB_OUTPUT) throw failure('格式', '缺少 GITHUB_OUTPUT。');
    if (!process.env.GITHUB_STEP_SUMMARY) throw failure('格式', '缺少 GITHUB_STEP_SUMMARY。');
    const reason = result.state === 'current' ? '觸發 SHA 與 main 相同。' : '觸發 SHA 已不是 main 最新版本，略過此部署。';
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      `### 部署版本檢查\n\n- 觸發 SHA：\`${process.env.GITHUB_SHA.toLowerCase()}\`\n- main SHA：\`${result.mainSha}\`\n- 結果：${result.state}；${reason}\n\n此檢查僅比較 Git commit，未檢查資料庫狀態。\n`);
    await appendFile(process.env.GITHUB_OUTPUT, `state=${result.state}\n`);
    console.log(`部署版本檢查：${result.state}`);
  } catch (caught) {
    error = caught;
    // Never print tokens, response bodies, request URLs, or underlying network errors.
    const message = /^\[(權限|格式|API|網路)\]/.test(error?.message ?? '')
      ? error.message : '[輸出] 無法寫入 GitHub Actions 檢查結果。';
    console.error(message);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const triggerSha = SHA_PATTERN.test(process.env.GITHUB_SHA ?? '') ? process.env.GITHUB_SHA.toLowerCase() : '無效或缺少';
      await appendFile(process.env.GITHUB_STEP_SUMMARY,
        `### 部署版本檢查失敗\n\n- 觸發 SHA：\`${triggerSha}\`\n- main SHA：\`${result?.mainSha ?? '未驗證'}\`\n- 原因：${message}\n\n此檢查未確認資料庫狀態。\n`).catch(() => {});
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
