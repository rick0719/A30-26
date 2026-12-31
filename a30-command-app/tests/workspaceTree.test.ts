import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkspaceTree,
  filterNoiseItems,
  filterWorkspaceTree,
  getAncestorRelativeDirs,
  isNoiseWorkspaceEntry,
  joinWorkspacePath,
  listProjectFolders,
  scopeItemsToProject,
  extractPathsFromToolStep,
} from '../src/lib/workspaceTree.ts';

test('builds nested folder hierarchy sorted dirs-first with file counts', () => {
  const tree = buildWorkspaceTree(
    [
      { caminho: '/ws/README.md', relativo: 'README.md', tipo: 'file' },
      { caminho: '/ws/calculadora', relativo: 'calculadora', tipo: 'dir' },
      { caminho: '/ws/calculadora/src/app.js', relativo: 'calculadora/src/app.js', tipo: 'file' },
      { caminho: '/ws/calculadora/index.html', relativo: 'calculadora/index.html', tipo: 'file' },
    ],
    '/ws'
  );

  assert.equal(tree.length, 2);
  assert.equal(tree[0].name, 'calculadora');
  assert.equal(tree[0].kind, 'dir');
  assert.equal(tree[0].fileCount, 2);
  assert.equal(tree[1].name, 'README.md');
  assert.equal(tree[0].children[0].name, 'src');
  assert.equal(tree[0].children[0].children[0].name, 'app.js');
});

test('propagates new (green) and modified (orange) markers to parent folders with orange priority', () => {
  const tree = buildWorkspaceTree(
    [
      { caminho: '/ws/calc/index.html', relativo: 'calc/index.html', tipo: 'file' },
      { caminho: '/ws/calc/src/app.js', relativo: 'calc/src/app.js', tipo: 'file' },
      { caminho: '/ws/novo/style.css', relativo: 'novo/style.css', tipo: 'file' },
    ],
    '/ws',
    {
      '/ws/calc/index.html': 'new',
      '/ws/calc/src/app.js': 'modified',
      '/ws/novo/style.css': 'new',
    }
  );

  const calc = tree.find((n) => n.name === 'calc')!;
  const novo = tree.find((n) => n.name === 'novo')!;
  assert.equal(calc.marker, 'modified');
  assert.equal(calc.children.find((n) => n.name === 'src')?.marker, 'modified');
  assert.equal(novo.marker, 'new');

  const agedTree = buildWorkspaceTree(
    [
      { caminho: '/ws/velha/a.js', relativo: 'velha/a.js', tipo: 'file' },
      { caminho: '/ws/mista/a.js', relativo: 'mista/a.js', tipo: 'file' },
      { caminho: '/ws/mista/b.js', relativo: 'mista/b.js', tipo: 'file' },
    ],
    '/ws',
    {
      '/ws/velha/a.js': 'existing',
      '/ws/mista/a.js': 'existing',
      '/ws/mista/b.js': 'new',
    }
  );
  assert.equal(agedTree.find((n) => n.name === 'velha')?.marker, 'existing');
  assert.equal(agedTree.find((n) => n.name === 'mista')?.marker, 'new');
});

test('filters tree preserving matching branch ancestors and extracts ancestor dirs', () => {
  const tree = buildWorkspaceTree(
    [
      { caminho: '/ws/calc/src/math.js', relativo: 'calc/src/math.js', tipo: 'file' },
      { caminho: '/ws/docs/notes.md', relativo: 'docs/notes.md', tipo: 'file' },
    ],
    '/ws'
  );
  const filtered = filterWorkspaceTree(tree, 'math');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].name, 'calc');
  assert.equal(filtered[0].children[0].children[0].name, 'math.js');
  assert.deepEqual(getAncestorRelativeDirs('calc/src/math.js'), ['calc', 'calc/src']);
  assert.deepEqual(extractPathsFromToolStep({ filePath: 'calc/src/math.js' }), ['calc/src/math.js']);
});

test('filters out backup, a30.bak, cache, and graphify-out noise entries', () => {
  assert.equal(isNoiseWorkspaceEntry('calculadora/script.js.backup'), true);
  assert.equal(isNoiseWorkspaceEntry('rpg_web3d/src/index.ts.a30.bak.backup'), true);
  assert.equal(isNoiseWorkspaceEntry('rpg_web3d/index.html.a30.bak'), true);
  assert.equal(isNoiseWorkspaceEntry('graphify-out/graph.json'), true);
  assert.equal(isNoiseWorkspaceEntry('node_modules/lodash/index.js'), true);
  assert.equal(isNoiseWorkspaceEntry('.DS_Store'), true);
  assert.equal(isNoiseWorkspaceEntry('calculadora/index.html'), false);
  assert.equal(isNoiseWorkspaceEntry('calculadora/script.js'), false);

  const items = [
    { caminho: 'C:\\ws\\calculadora', relativo: 'calculadora', tipo: 'dir' as const },
    { caminho: 'C:\\ws\\calculadora\\index.html', relativo: 'calculadora/index.html', tipo: 'file' as const },
    { caminho: 'C:\\ws\\calculadora\\script.js.backup', relativo: 'calculadora/script.js.backup', tipo: 'file' as const },
    { caminho: 'C:\\ws\\rpg_web3d', relativo: 'rpg_web3d', tipo: 'dir' as const },
    { caminho: 'C:\\ws\\rpg_web3d\\index.ts', relativo: 'rpg_web3d/index.ts', tipo: 'file' as const },
    { caminho: 'C:\\ws\\graphify-out', relativo: 'graphify-out', tipo: 'dir' as const },
    { caminho: 'C:\\ws\\gato_quarto.jpg', relativo: 'gato_quarto.jpg', tipo: 'file' as const },
  ];
  const clean = filterNoiseItems(items, 'C:\\ws');
  assert.equal(clean.some((i) => i.relativo.includes('.backup')), false);
  assert.equal(clean.some((i) => i.relativo.includes('graphify-out')), false);

  const projects = listProjectFolders(clean, 'C:\\ws');
  assert.deepEqual(projects, ['calculadora', 'rpg_web3d']);

  const scoped = scopeItemsToProject(clean, 'C:\\ws', 'calculadora');
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0].relativo, 'index.html');
  assert.equal(scoped.some((i) => i.relativo.includes('gato_quarto')), false);
  assert.equal(scoped.some((i) => i.relativo.includes('rpg_web3d')), false);

  assert.equal(
    joinWorkspacePath('C:\\Users\\snop0\\Documents\\A30-OpenCode-Workspaces', 'calculadora'),
    'C:\\Users\\snop0\\Documents\\A30-OpenCode-Workspaces\\calculadora'
  );
  assert.equal(
    joinWorkspacePath('~/Documents/A30-OpenCode-Workspaces', 'calculadora'),
    '~/Documents/A30-OpenCode-Workspaces/calculadora'
  );
});
