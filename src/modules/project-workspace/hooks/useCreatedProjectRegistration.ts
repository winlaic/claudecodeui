import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { NavigateFunction } from 'react-router-dom';

import type { Project, ProjectSession } from '@/shared/types';

type CreatedProjectRegistration = {
  setProjects: Dispatch<SetStateAction<Project[]>>;
  setSelectedProject: Dispatch<SetStateAction<Project | null>>;
  setSelectedSession: Dispatch<SetStateAction<ProjectSession | null>>;
  navigate: NavigateFunction;
  refreshProjects: () => Promise<void>;
};

/** Workspace state registers confirmed project creations without discarding loaded session pages. */
export function useCreatedProjectRegistration({ setProjects, setSelectedProject, setSelectedSession, navigate, refreshProjects }: CreatedProjectRegistration) {
  return useCallback((project: Project) => {
    setProjects(previous => {
      const existing = previous.find(candidate => candidate.projectId === project.projectId);
      const registered = existing ? { ...existing, ...project,
        sessions: existing.sessions ?? project.sessions, sessionMeta: existing.sessionMeta ?? project.sessionMeta } : project;
      return [registered, ...previous.filter(candidate => candidate.projectId !== project.projectId)];
    });
    setSelectedProject(project);
    setSelectedSession(null);
    navigate('/');
    // Starts a new authoritative request immediately, superseding snapshots begun before creation.
    void refreshProjects();
  }, [navigate, refreshProjects, setProjects, setSelectedProject, setSelectedSession]);
}
