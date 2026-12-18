const assert = require('assert');
const updater = require('../../services/updater');

describe('Desktop App Self-Update Suite', () => {
  const mockReleasePayload = {
    tag_name: 'v1.2.28',
    name: 'v1.2.28 Stable Release',
    html_url: 'https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/tag/v1.2.28',
    body: 'Release notes for v1.2.28',
    published_at: '2026-12-15T00:00:00Z',
    assets: [
      {
        name: 'AI Skill & Plugin Manager Desktop-1.2.28-win.zip',
        browser_download_url: 'https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/download/v1.2.28/AI.Skill.Plugin.Manager.Desktop-1.2.28-win.zip'
      }
    ]
  };
  const mockFetchJson = async () => mockReleasePayload;

  test('Semver comparison handles standard, v-prefixed, build metadata, and SemVer 2.0.0 prerelease versions', () => {
    assert.strictEqual(updater.compareSemver('1.2.23', '1.2.22'), 1);
    assert.strictEqual(updater.compareSemver('1.2.22', '1.2.22'), 0);
    assert.strictEqual(updater.compareSemver('1.2.21', '1.2.22'), -1);
    assert.strictEqual(updater.compareSemver('v1.2.23', '1.2.22'), 1);
    assert.strictEqual(updater.compareSemver('1.2.23', 'v1.2.23'), 0);
    assert.strictEqual(updater.compareSemver('2.0.0', '1.9.99'), 1);
    // SemVer 2.0.0 §11: stable release > pre-release of the same core version
    assert.strictEqual(updater.compareSemver('1.2.28', '1.2.28-dev'), 1);
    assert.strictEqual(updater.compareSemver('1.2.28-dev', '1.2.28'), -1);
    assert.strictEqual(updater.compareSemver('1.2.28-rc.2', '1.2.28-rc.1'), 1);
    assert.strictEqual(updater.compareSemver('1.2.28+build42', '1.2.28'), 0);
  });

  test('checkAppUpdate detects newer releases (including 1.2.28-dev -> 1.2.28) offline and resolves Windows zip asset', async () => {
    const result = await updater.checkAppUpdate('1.2.28-dev', 'MaximXR/Antigravity-Plugin-Manager', { fetchJson: mockFetchJson });
    assert.strictEqual(typeof result, 'object');
    assert.strictEqual(result.hasUpdate, true);
    assert.strictEqual(result.remoteVersion, '1.2.28');
    assert(result.downloadUrl.endsWith('-win.zip'), 'downloadUrl must resolve to the -win.zip asset');
    assert(result.releaseUrl.includes('github.com'), 'releaseUrl must point to GitHub');
  });

  test('checkAppUpdate reports no update when running current or ahead version', async () => {
    const result = await updater.checkAppUpdate('99.99.99', 'MaximXR/Antigravity-Plugin-Manager', { fetchJson: mockFetchJson });
    assert.strictEqual(typeof result, 'object');
    assert.strictEqual(result.hasUpdate, false);
    assert.strictEqual(result.currentVersion, '99.99.99');
  });
});
