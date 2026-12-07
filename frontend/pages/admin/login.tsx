import Head from 'next/head';
import styles from '../../components/OfficeLogin.module.css';

export { loginScreen as getServerSideProps } from '../../server/office-auth';

type LoginProps = { csrf: string; next: string; error: string };

export default function OfficeLogin({ csrf, next, error }: LoginProps) {
  return (
    <div className={styles.page}>
      <Head>
        <title>Вход в панель управления | Макс Групп</title>
        <meta name="robots" content="noindex, nofollow" />
        <link rel="icon" href="/favicon.ico" />
        <link rel="stylesheet" href="/assets/css/main.css" />
      </Head>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <a href="/" aria-label="Макс Групп, на главную">
            <img src="/assets/img/brand/logo.svg" alt="Макс Групп" width="142" height="38" />
          </a>
          <a className={styles.homeLink} href="/">На сайт</a>
        </div>
      </header>
      <main className={styles.main}>
        <div className={styles.card}>
          <section aria-labelledby="office-login-title" className={styles.content}>
            <h1 id="office-login-title" className={styles.heading}>Вход в панель управления</h1>
            <form method="post" action="/api/office/sign-in/" className={styles.form}>
              <input type="hidden" name="csrfmiddlewaretoken" value={csrf} />
              <input type="hidden" name="next" value={next} />
              <label className="field">
                <span className="field__label">Имя пользователя</span>
                <input className="field__control" type="text" name="username" autoComplete="username"
                  autoCapitalize="none" spellCheck={false} required />
              </label>
              <label className="field">
                <span className="field__label">Пароль</span>
                <input className="field__control" type="password" name="password" autoComplete="current-password" required />
              </label>
              <div className={styles.options}>
                <label><input type="checkbox" name="remember" /> Запомнить меня</label>
                <a className={styles.homeLink} href="/admin/password_reset/">Забыли пароль?</a>
              </div>
              {error && <p role="alert" className={styles.error}>{error}</p>}
              <button className="btn btn--primary" type="submit">Войти</button>
            </form>
          </section>
          <div className={styles.photo}>
            <img alt="" src="/assets/img/quiz/chery-tiggo-8-plus-800.webp" width="1254" height="1254"
              srcSet="/assets/img/quiz/chery-tiggo-8-plus-480.webp 480w, /assets/img/quiz/chery-tiggo-8-plus-800.webp 800w, /assets/img/quiz/chery-tiggo-8-plus.webp 1254w"
              sizes="(max-width: 720px) 100vw, (max-width: 1240px) 50vw, 600px" />
          </div>
        </div>
      </main>
    </div>
  );
}
