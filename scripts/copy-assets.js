const fs = require('fs');
const path = require('path');

function copyDir(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyFile(src, dest) {
  const destDir = path.dirname(dest);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  fs.copyFileSync(src, dest);
}

const root = path.resolve(__dirname, '..');

// Copy renderer HTML, CSS, and JS
copyFile(
  path.join(root, 'src', 'renderer', 'index.html'),
  path.join(root, 'dist', 'renderer', 'index.html')
);
copyFile(
  path.join(root, 'src', 'renderer', 'styles.css'),
  path.join(root, 'dist', 'renderer', 'styles.css')
);
copyFile(
  path.join(root, 'src', 'renderer', 'renderer.js'),
  path.join(root, 'dist', 'renderer', 'renderer.js')
);

// Copy nunjucks template and icon
copyFile(
  path.join(root, 'src', 'assets', 'notebookTemplate.njk'),
  path.join(root, 'dist', 'assets', 'notebookTemplate.njk')
);
copyFile(
  path.join(root, 'src', 'assets', 'icon.png'),
  path.join(root, 'dist', 'assets', 'icon.png')
);

console.log('Assets copied successfully.');
