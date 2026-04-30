const { execFileSync } = require('child_process');
const path = require('path');

function hasValidSigningIdentity() {
  if (process.env.CSC_LINK || process.env.CSC_NAME) {
    return true;
  }

  try {
    const output = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8'
    });
    return /"Developer ID Application:/.test(output) || /"Apple Development:/.test(output);
  } catch {
    return false;
  }
}

exports.default = async function signMacAdHoc(context) {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  if (hasValidSigningIdentity()) {
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  const entitlementsPath = path.join(context.packager.projectDir, 'build', 'entitlements.mac.plist');

  execFileSync(
    'codesign',
    ['--force', '--deep', '--sign', '-', '--entitlements', entitlementsPath, appPath],
    { stdio: 'inherit' }
  );
};
