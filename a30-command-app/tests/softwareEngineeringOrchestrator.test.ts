import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildSoftwareEngineeringContext,
  finalizeEngineeringState,
  inventoryWorkspace,
  loadEngineeringState,
  saveEngineeringState,
  selectExistingProject,
} from '../server/modules/softwareEngineeringOrchestrator.ts';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-project-context-'));
  const app = path.join(root, 'calculadora');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'index.html'), '<main>Calculator</main>');
  fs.writeFileSync(path.join(app, 'package.json'), '{"scripts":{"build":"vite build"}}');
  return { root, app, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
function initialState(sessionId = 'session-1') {
  return { version: 2 as const, sessionId, activeProjectPath: null, activeProjectName: null, stack: [], lastTask: '', updatedAt: '' };
}

test('routes improvement requests to a uniquely matching existing project', () => {
  const f = fixture();
  try {
    const projects = inventoryWorkspace(f.root);
    const built = buildSoftwareEngineeringContext({
      root: f.root, sessionId: 'session-1', prompt: 'Deixe a calculadora mais bonita',
      state: initialState(), projects,
    });
    assert.equal(built.activeProject?.path, f.app);
    assert.match(built.context, /AUTHORITATIVE ACTIVE PROJECT: calculadora/);
    assert.match(built.context, /OpenCode native Build agent owns planning/);
    assert.doesNotMatch(built.context, /A30 SOFTWARE ENGINEERING ORCHESTRATOR/);
  } finally { f.cleanup(); }
});

test('keeps selected project for follow-up requests and does not create sibling projects', () => {
  const f = fixture();
  try {
    const projects = inventoryWorkspace(f.root);
    const selected = buildSoftwareEngineeringContext({
      root: f.root, sessionId: 'session-1', prompt: 'Melhore a calculadora',
      state: initialState(), projects,
    });
    const followup = buildSoftwareEngineeringContext({
      root: f.root, sessionId: 'session-1', prompt: 'Adicione histórico e tema escuro',
      state: selected.state, projects,
    });
    assert.equal(followup.activeProject?.path, f.app);
    assert.match(followup.context, /Do not create a sibling copy/);
  } finally { f.cleanup(); }
});

test('selects a different existing project only when the request identifies it', () => {
  const f = fixture();
  try {
    const other = path.join(f.root, 'controle-financeiro');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'index.html'), '<main>Finance</main>');
    const projects = inventoryWorkspace(f.root);
    const result = buildSoftwareEngineeringContext({
      root: f.root, sessionId: 'session-1', prompt: 'Corrija o painel controle financeiro',
      state: { ...initialState(), activeProjectPath: f.app, activeProjectName: 'calculadora' },
      projects,
    });
    assert.equal(result.activeProject?.path, other);
  } finally { f.cleanup(); }
});

test('explicit new-project request clears active project but preserves existing projects', () => {
  const f = fixture();
  try {
    const projects = inventoryWorkspace(f.root);
    const result = buildSoftwareEngineeringContext({
      root: f.root, sessionId: 'session-1', prompt: 'Crie um novo projeto de controle financeiro',
      state: { ...initialState(), activeProjectPath: f.app, activeProjectName: 'calculadora' },
      projects,
    });
    assert.equal(result.activeProject, null);
    assert.match(result.context, /explicitly requested a new\/different project/);
  } finally { f.cleanup(); }
});

test('rejects persisted active-project paths outside the authoritative workspace', () => {
  const f = fixture();
  try {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-outside-'));
    try {
      const state = { ...initialState(), activeProjectPath: outside, activeProjectName: 'outside' };
      saveEngineeringState(f.root, state);
      const loaded = loadEngineeringState(f.root, 'session-1');
      assert.equal(loaded.activeProjectPath, null);
      const built = buildSoftwareEngineeringContext({ root: f.root, sessionId: 'session-1', prompt: 'Continue', state, projects: inventoryWorkspace(f.root) });
      assert.equal(built.activeProject, null);
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  } finally { f.cleanup(); }
});

test('persists project identity and migrates legacy version-one state', () => {
  const f = fixture();
  try {
    const state = { ...initialState(), activeProjectPath: f.app, activeProjectName: 'calculadora', lastTask: 'Refino visual' };
    saveEngineeringState(f.root, state);
    const restored = loadEngineeringState(f.root, 'session-1');
    assert.equal(restored.version, 2);
    assert.equal(restored.activeProjectPath, f.app);
    assert.equal(restored.lastTask, 'Refino visual');
  } finally { f.cleanup(); }
});

test('records exactly one newly created project and avoids guessing among multiple projects', () => {
  const f = fixture();
  try {
    const before = inventoryWorkspace(f.root);
    const first = path.join(f.root, 'controle-financeiro');
    fs.mkdirSync(first);
    fs.writeFileSync(path.join(first, 'index.html'), '<main>Finance</main>');
    const afterOne = inventoryWorkspace(f.root);
    const one = finalizeEngineeringState({ state: initialState('session-2'), prompt: 'Crie um novo projeto', projectsBefore: before, projectsAfter: afterOne });
    assert.equal(one.activeProjectPath, first);

    const second = path.join(f.root, 'portfolio');
    fs.mkdirSync(second);
    fs.writeFileSync(path.join(second, 'index.html'), '<main>Portfolio</main>');
    const afterTwo = inventoryWorkspace(f.root);
    const ambiguous = finalizeEngineeringState({ state: initialState('session-3'), prompt: 'Crie dois projetos', projectsBefore: before, projectsAfter: afterTwo });
    assert.equal(ambiguous.activeProjectPath, null);
  } finally { f.cleanup(); }
});

test('does not fuzzy-match a partial project name or guess on ties', () => {
  const projects = [
    { name: 'calculadora', path: 'C:/workspace/calculadora', files: 2, markers: ['index.html'] },
    { name: 'calculadora-historico', path: 'C:/workspace/calculadora-historico', files: 3, markers: ['index.html'] },
  ];
  assert.equal(selectExistingProject('Ajuste a calculadora', projects)?.name, 'calculadora');
  assert.equal(selectExistingProject('Ajuste a calculadora historico', projects)?.name, 'calculadora-historico');
  assert.equal(selectExistingProject('Ajuste o projeto existente', projects), null);
});
