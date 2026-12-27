import { useEffect, useState } from 'react';
import type { ModelSummary } from '../../lib/models';
import Lifter, { LifterBuild } from './Lifter';
import Popup from './Popup';

const TRAIN_MS = 5000;

/** After a model is created: "Training The X…" while its character is drawn pixel by pixel, then the same pop-up
 *  turns into the "built" message with the finished character. The model already exists when this opens; the wait is
 *  for show. It can't be dismissed until it is done. */
const BuildPopup = ({ model, onTrained, onClose }: { model: ModelSummary; onTrained: () => void; onClose: () => void }) => {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => { setDone(true); onTrained(); }, TRAIN_MS);
    return () => window.clearTimeout(t);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Popup label={done ? 'Model built' : 'Training your model'} onClose={() => { if (done) onClose(); }} dismissOnClick>
      <div className="mp-train">
        {done ? <Lifter colors={model.colors} size={112} /> : <LifterBuild colors={model.colors} size={112} ms={TRAIN_MS - 300} />}
        <p className="mp-popup-msg" role="status">
          {done
            ? `${model.name} built successfully. Check tomorrow morning for the first set of picks!`
            : <><span className="mp-wheel" aria-hidden="true" />Training {model.name}…</>}
        </p>
      </div>
    </Popup>
  );
};

export default BuildPopup;
