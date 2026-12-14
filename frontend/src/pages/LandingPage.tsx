import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';

// three.js is large: load it only on this page.
const WeightroomHero = lazy(() => import('../components/WeightroomHero'));

const links = (
  <>
    <Link to="/games" className="hero-link">Games</Link>
    <Link to="/models" className="hero-link">Models</Link>
  </>
);

/** First page: full-screen voxel hero; the two launch points fade in near the top once it has built. */
const LandingPage = () => (
  <main className="landing-hero">
    <h1 className="visually-hidden">weightroom.io: college basketball games and prediction models</h1>
    <Suspense fallback={<div className="hero-fallback" />}>
      <WeightroomHero height="100dvh">{links}</WeightroomHero>
    </Suspense>
  </main>
);

export default LandingPage;
