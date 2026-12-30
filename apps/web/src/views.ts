/** The parts of the app that are loaded when they are opened. main.tsx asks for them together with the app itself. */
export const views = {
  textbooks: () => import('./features/academy/Textbooks'),
  questions: () => import('./features/academy/QuestionBankView').then((m) => ({ default: m.QuestionBankView })),
  exam: () => import('./components/ExamView').then((m) => ({ default: m.ExamView })),
  pbq: () => import('./components/pbq/PbqView').then((m) => ({ default: m.PbqView })),
  datacenter: () => {
    // The 3D room is most of the page: asked for together with it, where it is what opens (src/state/studio.ts).
    if (window.innerWidth > 900) void import('./features/rack/Rack3DCanvas').catch(() => {});
    return import('./features/rack/DataCenterStudio').then((m) => ({ default: m.DataCenterStudio }));
  },
  authoring: () => import('./features/academy/AuthoringView').then((m) => ({ default: m.AuthoringView })),
  admin: () => import('./features/admin/AdminView').then((m) => ({ default: m.AdminView })),
};
