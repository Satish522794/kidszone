import React from 'react';
import { Gift } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export const CartOfferBanner: React.FC<{ showNote?: boolean }> = ({ showNote = false }) => {
  const { cart, siteSettings } = useStore();
  const { totalQty, freeQty, offerRemaining } = cart;
  const step = totalQty > 0 && totalQty % 4 === 0 ? 4 : totalQty % 4;

  const progressText = freeQty
    ? `${freeQty} free item${freeQty > 1 ? 's' : ''} unlocked! Add ${offerRemaining} more for the next free outfit.`
    : totalQty === 0
      ? 'Add 4 outfits to get the lowest-priced one free.'
      : `Add ${offerRemaining} more outfit${offerRemaining > 1 ? 's' : ''} to get 1 FREE.`;

  return (
    <div className="kz-cart-offer" data-step={step}>
      <div className="kz-cart-offer__top">
        <span className="kz-deal-icon" aria-hidden="true">
          <Gift size={16} />
        </span>
        <div>
          <h4>{siteSettings.offerHeadline || 'Buy 3 Get 1 FREE'}</h4>
          <p className="kz-offer-progress">{progressText}</p>
        </div>
      </div>
      <ol className="kz-offer-steps" aria-hidden="true">
        <li className={step >= 1 ? 'active' : ''}>1</li>
        <li className={step >= 2 ? 'active' : ''}>2</li>
        <li className={step >= 3 ? 'active' : ''}>3</li>
        <li className={step >= 4 ? 'free-active' : ''}>FREE</li>
      </ol>
      {showNote && (
        <p className="kz-cart-offer__note">
          Lowest-priced item free for every 4 items · applied automatically
        </p>
      )}
    </div>
  );
};
