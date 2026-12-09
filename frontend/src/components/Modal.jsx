import { createPortal } from 'react-dom';

/**
 * Modal rendered into document.body: page containers use CSS animations/transforms,
 * which would otherwise trap `position: fixed` and mis-place the dialog.
 */
function Modal({ onClose, wide = false, children }) {
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal-panel${wide ? ' modal-wide' : ''}`} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body
  );
}

export default Modal;
