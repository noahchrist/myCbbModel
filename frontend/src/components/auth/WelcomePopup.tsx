import Popup from '../models/Popup';

/** Shown once, right after an account is created: what the two tabs are for, and where to start. */
const WelcomePopup = ({ username, onBuild, onExplore, onClose }: {
  username: string; onBuild: () => void; onExplore: () => void; onClose: () => void;
}) => (
  <Popup label={`Welcome, ${username}`} onClose={onClose}>
    <div className="wp">
      <h2 className="wp-title">Welcome, {username}!</h2>
      <dl className="wp-tabs">
        <div><dt>Games</dt><dd>Stats, trends, and line movement for every matchup.</dd></div>
        <div><dt>Models</dt><dd>Daily picks from the community, or from models you build yourself.</dd></div>
      </dl>
      <p className="mp-popup-msg">Build your first model now, or take a look around.</p>
      <div className="wp-actions">
        <button className="mp-switch mp-orange" onClick={onBuild}>Build a Model</button>
        <button className="mp-btn-cancel" onClick={onExplore}>Explore the Site</button>
      </div>
    </div>
  </Popup>
);

export default WelcomePopup;
