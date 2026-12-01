import type { PageConfig } from 'next';
import { loadPage } from '../lib/cms';
export { SitePage as default } from '../components/SitePage';

export const getServerSideProps = loadPage;

// Existing galleries, quizzes and forms run their own small scripts. Keep these SSR pages HTML-only.
export const config: PageConfig = { runtime: 'nodejs', unstable_runtimeJS: false };
