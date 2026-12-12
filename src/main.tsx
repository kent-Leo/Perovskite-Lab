import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { demoWorkspace, prepareWorkspace, WorkspaceProvider } from './state/workspace';
import { bootstrapDesktopProject } from './state/desktop-bootstrap-2026.11.5';
import { AiSessionProvider } from './state/ai-session-2026.10.24';
import {
  BROWSER_STORAGE_KEY,
  desktopProject,
  draftStorageKey,
  parseProject,
} from './services/desktop-project-2026.11.4';
import { hasLargeWorkspaceDraft, readLargeWorkspaceDraft } from './services/large-workspace-draft-2026.12.12';
import './styles.css';

async function start() {
  const initial = desktopProject?.initial;
  const key = desktopProject ? draftStorageKey(initial?.path) : BROWSER_STORAGE_KEY;
  let indexedDraft: string | undefined;
  let webWorkspace;
  let storageError = '';
  if (!initial?.explicit && hasLargeWorkspaceDraft(key)) {
    try {
      indexedDraft = await readLargeWorkspaceDraft(key);
      if (!desktopProject) webWorkspace = prepareWorkspace(parseProject(indexedDraft).workspace);
    } catch {
      storageError = '无法恢复本地项目草稿。可以打开已保存的项目文件或工作区备份。';
      if (!desktopProject) webWorkspace = prepareWorkspace(demoWorkspace());
    }
  }
  const desktop = bootstrapDesktopProject(indexedDraft);

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <WorkspaceProvider
        initialWorkspace={desktop.workspace ?? webWorkspace}
        storageKey={desktop.storageKey}
        initialDirty={desktop.dirty}
        initialStorageError={storageError}
      >
        <AiSessionProvider>
          <App desktopBootstrap={desktop} />
        </AiSessionProvider>
      </WorkspaceProvider>
    </React.StrictMode>,
  );
}

void start();
