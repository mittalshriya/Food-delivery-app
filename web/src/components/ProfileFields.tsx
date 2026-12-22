import { allergen, capital, DIETS } from '../lib/format';
import type { ProfileDraft } from '../lib/profile';
import type { Diet, Meta } from '../lib/types';
import { DietMark } from './ui';

export function ProfileFields({ meta, value, onChange }: {
  meta: Meta; value: ProfileDraft; onChange: (next: ProfileDraft) => void;
}) {
  const set = (change: Partial<ProfileDraft>) => onChange({ ...value, ...change });
  const toggle = (key: string) => set({
    allergens: value.allergens.includes(key)
      ? value.allergens.filter((a) => a !== key)
      : [...value.allergens, key],
  });
  const diets = (Object.keys(DIETS) as Diet[]).filter((d) => meta.diets.includes(d));

  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="choices">
          {diets.map((diet) => (
            <label key={diet} className="choice">
              <input type="radio" name="diet" required value={diet} checked={value.diet === diet}
                onChange={() => set({ diet })} />
              <span className="choice-title">{DIETS[diet].label}</span>
              <span className="choice-marks">
                {DIETS[diet].marks.map((m) => <DietMark key={m} type={m} label={false} />)}
              </span>
              <span className="choice-hint">{DIETS[diet].hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset aria-describedby="allergen-hint">
        <legend>Anything you are allergic to?</legend>
        <p className="hint" id="allergen-hint">Dishes tagged with these are blocked. Leave blank if there are none.</p>
        <div className="chips">
          {meta.allergens.map((key) => (
            <label key={key} className="chip">
              <input type="checkbox" checked={value.allergens.includes(key)} onChange={() => toggle(key)} />
              <span>{capital(allergen(key))}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field-row">
        <div className="field">
          <label htmlFor="city">City</label>
          <select id="city" required value={value.city} onChange={(e) => set({ city: e.target.value })}>
            <option value="" disabled>Choose a city</option>
            {meta.cities.map((c) => <option key={c.name}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="budget">Usual budget per order</label>
          <span className="money-input">
            <span aria-hidden="true">₹</span>
            <input id="budget" type="number" inputMode="numeric" required min={1} max={1000000} step={1}
              value={value.budget} onChange={(e) => set({ budget: e.target.value })} />
          </span>
        </div>
      </div>
      <div className="field">
        <label htmlFor="address">Delivery address</label>
        <textarea id="address" required rows={2} maxLength={300} autoComplete="street-address" value={value.address}
          aria-describedby="address-hint" onChange={(e) => set({ address: e.target.value })} />
        <p className="hint" id="address-hint">
          Delivery times are approximate. They are measured from a central point in {value.city || 'your city'}, not your exact door.
        </p>
      </div>
    </>
  );
}
