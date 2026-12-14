import { Link } from 'react-router-dom';

const LandingPage = () => (
  <div className="landing">
    <section className="hero">
      <img className="hero-mark" src="/logo-lift.gif" alt="" width={128} height={128} />
      <div className="hero-copy">
        <h1>College basketball, by the numbers.</h1>
        <p>
          weightroom puts KenPom ratings, betting lines and recent results side by side for every
          Division I game, and lets you build your own prediction models to test against the books.
        </p>
      </div>
    </section>

    <section className="launch-grid" aria-label="Get started">
      <Link to="/games" className="launch-card launch-games">
        <span className="launch-kicker">Games</span>
        <h2>Today&rsquo;s slate &rarr;</h2>
        <p>
          Every upcoming game with the spread and total. Open a game for line movement, each
          team&rsquo;s last 10 against the spread and the total, and KenPom trends.
        </p>
      </Link>
      <Link to="/models" className="launch-card launch-models">
        <span className="launch-kicker">Models</span>
        <h2>Build a model &rarr;</h2>
        <p>
          Weight the KenPom stats you trust, get daily picks against the line, track how your
          models perform and see the community&rsquo;s best picks.
        </p>
      </Link>
    </section>
  </div>
);

export default LandingPage;
