import Popup from './Popup';
import '../../styles/auth.css'; // .wp (the welcome pop-up's layout)

/** Over the builder each time it opens: what a model is and what each setting does. Clicking outside just starts. */
const BuildIntro = ({ onStart, onCancel }: { onStart: () => void; onCancel: () => void }) => (
  <Popup label="Build a Model" onClose={onStart}>
    <div className="wp wp-intro">
      <h2 className="wp-title">Build a Model</h2>
      <p className="mp-popup-msg">Create a model that fits your style. Each one is a linear regression trained on advanced stats from tens of thousands of past games.</p>
      <dl className="wp-tabs">
        <div><dt>Training Dataset</dt><dd>Choose whether it learns more from recent or older seasons.</dd></div>
        <div><dt>Performance Sliders</dt><dd>Set how much each part of the game matters: 0 is unimportant, 5 is neutral, 10 is critical.</dd></div>
        <div><dt>Betting Style</dt><dd>Decide how selective it is and how much it stakes. Every model starts with 100 units.</dd></div>
      </dl>
      <p className="mp-popup-msg">As you adjust, you'll see how those settings would have performed so far this season. Build when you're ready, then check in each morning for new picks. Good luck!</p>
      <div className="wp-actions">
        <button className="mp-switch mp-orange" onClick={onStart}>Get Started</button>
        <button className="mp-btn-cancel" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  </Popup>
);

export default BuildIntro;
