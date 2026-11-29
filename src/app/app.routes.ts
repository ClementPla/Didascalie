import { CanActivateFn, Routes } from '@angular/router';
import { IS_ANDROID } from './core/platform';
import { GalleryComponent } from './features/gallery/gallery.component';
import {
  adminGuard,
  projectOpenGuard,
  projectStartedGuard,
} from './guards/project-started.guard';
import { saveBeforeLeavingGuard } from './guards/unsaved-changes.guard';
import { EditorComponent } from './features/editor/editor.component';
import { ExportComponent } from './features/export/export.component';
import { LauncherComponent } from './features/launcher/launcher.component';
import { RegistrationComponent } from './features/registration/components/registration.component';
/** Views that do not exist in the tablet build. */
const notOnAndroid: CanActivateFn = () => !IS_ANDROID;

export const routes: Routes = [
  { path: '', component: LauncherComponent },
  {
    // The project settings page, creating a project instead of editing one.
    path: 'new',
    loadComponent: () =>
      import('./features/project-settings/project-settings.component').then(
        (m) => m.ProjectSettingsComponent,
      ),
    data: { mode: 'create' },
  },
  {
    path: 'gallery',
    component: GalleryComponent,
    canActivate: [projectStartedGuard],
  },
  {
    path: 'editor',
    component: EditorComponent,
    canActivate: [projectStartedGuard],
    canDeactivate: [saveBeforeLeavingGuard],
  },
  {
    path: 'export',
    component: ExportComponent,
    canActivate: [notOnAndroid, projectStartedGuard],
  },
  {
    path: 'registration',
    component: RegistrationComponent,
    canActivate: [projectStartedGuard],
  },
  {
    path: 'model-lab',
    loadComponent: () =>
      import('./features/model-lab/model-lab.component').then(
        (m) => m.ModelLabComponent,
      ),
    canActivate: [projectStartedGuard],
  },
  {
    path: 'inspect',
    loadComponent: () =>
      import('./features/inspect/inspect.component').then(
        (m) => m.InspectComponent,
      ),
    canActivate: [projectStartedGuard],
  },
  {
    path: 'settings',
    loadComponent: () =>
      import('./features/project-settings/project-settings.component').then(
        (m) => m.ProjectSettingsComponent,
      ),
    canActivate: [adminGuard],
  },
  {
    // Reachable without a session: this is where one logs in.
    path: 'users',
    loadComponent: () =>
      import('./features/users/users.component').then((m) => m.UsersComponent),
    canActivate: [projectOpenGuard],
  },
  {
    path: 'agreement',
    loadComponent: () =>
      import('./features/agreement/agreement.component').then(
        (m) => m.AgreementComponent,
      ),
    canActivate: [adminGuard],
  },
  {
    path: 'composite-registration-viewport-popout',
    loadComponent: () =>
      import('./features/registration/components/popout-composite-viewport/popout-composite-viewport.component').then(
        (m) => m.CompositePopoutComponent,
      ),
  },
];
