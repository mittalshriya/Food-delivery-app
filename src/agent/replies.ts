import type { Language } from './language.js';

/** Replies written by code, for the steps that need no model: confirming an order and checking the cart. */
interface Summary { restaurant: { name: string }; items: { name: string; quantity: number }[]; total: number; address: string; eta_minutes: number; warnings?: { code: string }[] }

const rs = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const items = (s: Summary) => s.items.map((i) => `${i.quantity} x ${i.name}`).join(', ');

export const replies = {
  placed: (l: Language, o: Summary) => l === 'hinglish'
    ? `Aapka order place ho gaya hai: ${o.restaurant.name} se ${items(o)}, total ${rs(o.total)}. Lagbhag ${o.eta_minutes} minute mein ${o.address} pahunch jayega.`
    : `Your order has been placed: ${items(o)} from ${o.restaurant.name}, ${rs(o.total)} in total. It should reach ${o.address} in about ${o.eta_minutes} minutes.`,
  confirmAgain: (l: Language, total: number) => l === 'hinglish'
    ? `Abhi kuch order nahi hua hai. Total ${rs(total)} hai, jo ₹2,000 se zyada hai, isliye ek baar aur confirm karein. Kya aap ${rs(total)} ka order chahte hain?`
    : `Nothing has been ordered yet. The total is ${rs(total)}, and anything above ₹2,000 needs a second yes. Do you still want this order for ${rs(total)}?`,
  preview: (l: Language, p: Summary) => {
    const over = p.warnings?.some((w) => w.code === 'OVER_BUDGET');
    return l === 'hinglish'
      ? `${p.restaurant.name} se ${items(p)}, total ${rs(p.total)}. ${p.address} par lagbhag ${p.eta_minutes} minute mein aayega.${over ? ' Yeh aapke usual budget se zyada hai.' : ''} Kya order kar dein?`
      : `${items(p)} from ${p.restaurant.name}, ${rs(p.total)} in total, to ${p.address} in about ${p.eta_minutes} minutes.${over ? ' This is above your usual budget.' : ''} Shall I place it?`;
  },
  noUsual: (l: Language) => l === 'hinglish'
    ? 'Mujhe abhi aapka usual nahi pata. Ek hi jagah se do baar order karein, phir main yaad rakhunga. Abhi kya khana hai?'
    : 'I do not know your usual yet. Order from the same place twice and I will remember it. What would you like today?',
  usualBlocked: (l: Language, place: string, why: string[]) => l === 'hinglish'
    ? `${place} wala aapka usual abhi order nahi ho sakta. ${why.join(' ')} Kuch aur dekhein?`
    : `Your usual from ${place} cannot be ordered now. ${why.join(' ')} Would you like something else?`,
  usualCartBusy: (l: Language, place: string) => l === 'hinglish'
    ? `Aapke cart mein pehle se kuch hai. Pehle ticket clear karein, phir main ${place} se aapka usual daal dunga.`
    : `Your ticket already has something on it. Clear it first, then I can add your usual from ${place}.`,
  leftOut: (l: Language, why: string[]) => (!why.length ? '' : l === 'hinglish' ? ` Yeh chhod diya: ${why.join(' ')}` : ` I left out what no longer fits: ${why.join(' ')}`),
  failed: (l: Language, message: string) => l === 'hinglish'
    ? `Abhi kuch order nahi hua hai. ${message} Apna cart dekh kar dobara try karein.`
    : `Nothing has been ordered. ${message} Check your order and try again.`,
};
