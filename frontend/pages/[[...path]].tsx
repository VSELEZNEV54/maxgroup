import type { PageConfig } from 'next';
import { loadPublicPage } from '../server/category-page';
export { SitePage as default } from '../components/SitePage';

export const getServerSideProps = loadPublicPage;

// Existing galleries, quizzes and forms run their own small scripts. Keep these SSR pages HTML-only.
export const config: PageConfig = { runtime: 'nodejs', unstable_runtimeJS: false };
