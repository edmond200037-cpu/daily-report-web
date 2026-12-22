// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8').replace(/\r\n/g, '\n');
const database = readFileSync('.github/workflows/database-tests.yml', 'utf8');
const jobs = Object.fromEntries(
  [...deploy.matchAll(/^  ([\w-]+):\n([\s\S]*?)(?=^  [\w-]+:\n|$(?![\s\S]))/gm)]
    .map((match) => [match[1], match[2]]),
);

describe('部署工作流程契約', () => {
  it('使用新版 Actions，同時固定應用程式 Node 與 Supabase CLI', () => {
    expect(deploy + database).not.toMatch(/actions\/[\w-]+@v4\b|upload-pages-artifact@v3\b|setup-cli@v1\b/);
    expect([...((deploy + database).matchAll(/node-version: (.+)/g))].map((m) => m[1].trim()))
      .toEqual(['22', '22', '22', '22', '22']);
    expect(jobs.release).toContain('version: 2.119.0');
  });

  it('核准前只檢查，核准後固定 commit，建置上傳後再驗證 main SHA 才連資料庫', () => {
    expect(jobs.build).not.toContain('upload-pages-artifact');
    expect(jobs.build).toContain('steps.test.outcome');
    expect(jobs.release).toContain('environment: production-database');
    expect(jobs.release).toContain('git rev-parse HEAD');
    const release = jobs.release;
    expect(release.indexOf('npm run build')).toBeLessThan(release.indexOf('upload-pages-artifact@v5'));
    expect(release.indexOf('upload-pages-artifact@v5')).toBeLessThan(release.indexOf('*verify-current-main'));
    expect(release).toMatch(/permissions:\n      contents: read\n    environment:/);
    const steps = release.split(/^      - /m);
    const mainCheck = steps.findIndex((step) => step.startsWith('*verify-current-main\n'));
    expect(mainCheck).toBeGreaterThan(0);
    const review = jobs['migration-review'];
    expect(review).toContain('GH_TOKEN: ${{ github.token }}');
    expect(review).toContain('id: verify');
    expect(review).toContain('run: node scripts/verify-deploy-sha.mjs');
    expect(review).toMatch(/run: node scripts\/verify-deploy-sha\.mjs\n(?:  #.*\n)*$/);
    expect(review).toContain('state: ${{ steps.verify.outputs.state }}');
    expect(release).toContain("if: github.ref == 'refs/heads/main' && needs.migration-review.outputs.state == 'current'");
    expect(release).toContain('state: ${{ steps.verify.outputs.state }}');
    expect(steps[mainCheck + 1]).toContain('run: node scripts/deploy-database.mjs');
    expect(steps[mainCheck + 1]).toContain("if: steps.verify.outputs.state == 'current'");
    expect(steps.find((step) => step.includes('run: node scripts/check-sync-api.mjs')))
      .toContain("if: steps.verify.outputs.state == 'current'");
    expect(steps.filter((step) => step.includes('SUPABASE_DB_URL'))).toHaveLength(1);
    expect(steps.find((step) => step.includes('SUPABASE_DB_URL'))).toContain('run: node scripts/deploy-database.mjs');
    expect(release).toContain('artifact_id: ${{ steps.pages.outputs.artifact_id }}');
    expect(release).toContain('retention-days: 7');
  });

  it('部署前比對同一次執行的產物，並重新驗證 main SHA', () => {
    expect(jobs.deploy).toContain('needs: release');
    expect(jobs.deploy).toContain("if: needs.release.outputs.state == 'current'");
    expect(jobs.deploy).toContain('state: ${{ steps.verify.outputs.state }}');
    expect(jobs.deploy).toContain("if: steps.verify.outputs.state == 'current' && steps.deployment.outcome == 'success'");
    expect(jobs.deploy.indexOf('actions/checkout@v7')).toBeLessThan(jobs.deploy.indexOf('*verify-current-main'));
    expect(jobs.deploy.indexOf('actions/setup-node@v7')).toBeLessThan(jobs.deploy.indexOf('*verify-current-main'));
    expect(jobs.deploy).toContain('gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/artifacts?per_page=100"');
    expect(jobs.deploy.indexOf('gh api')).toBeLessThan(jobs.deploy.indexOf('*verify-current-main'));
    expect(jobs.deploy).toMatch(/- \*verify-current-main\n      - id: deployment\n        if: steps\.verify\.outputs\.state == 'current'\n        uses: actions\/deploy-pages@v5/);
    expect(jobs.deploy).toContain('needs.release.outputs.artifact_id');
    expect(jobs.deploy).toContain('.name == "github-pages" and .expired == false and (.id | tostring) == $id');
    expect(jobs.deploy).toContain('從最新 main 使用 workflow_dispatch 開啟新執行');
    expect(jobs.deploy).toContain('contents: read');
    expect(jobs.deploy).toContain('actions: read');
  });

  it('比對 migration 失敗就停止，空清單只描述 Git 範圍', () => {
    const review = jobs['migration-review'];
    expect(review).toMatch(/if ! files=\$\(git diff --name-only "\$range" -- supabase\/migrations\); then[\s\S]*?exit 1\n +fi/);
    expect(review).toContain('此 Git 比對範圍內沒有 migration 檔案變更');
    expect(review).toContain('正式資料庫待套用的 migration 以核准後的 migration history 預檢與 dry-run 為準');
    expect(review).not.toContain('核准後只會');
  });

  it('保留單一核准關卡、序列發布與最終結果報告', () => {
    expect(deploy).toMatch(/concurrency:\n  group: pages\n  cancel-in-progress: false/);
    expect(Object.values(jobs).filter((job) => job.includes('environment: production-database'))).toHaveLength(1);
    expect(jobs.report).toContain('if: always()');
    expect(jobs.report).toContain('核准前已過期');
    expect(jobs.report).toContain('核准後、資料庫執行前已過期');
    expect(jobs.report).toContain('Pages 發布前已過期');
    expect(jobs.report).toContain('資料庫與 API 契約已執行，但 Pages 未發布');
    expect(jobs.report).toContain('禁止自動回滾');
    expect(jobs.report).toContain('請先查看最新 main 的部署，僅在沒有可接手的執行時');
    expect(jobs.report).toContain('needs: [database-tests, build, migration-review, release, deploy]');
    expect(jobs.report).toContain('permissions: {}');
    expect(jobs.report).not.toContain('secrets.');
    expect(jobs.report).toContain('僅在執行 SHA 仍等於最新 main、同次產物仍有效');
    expect(jobs.report).toContain('從最新 main 使用 workflow_dispatch 開啟新執行');
  });
});
