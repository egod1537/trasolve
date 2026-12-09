import { useId, useState } from 'react';
import { useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import { LocationIcon } from '@/shared/ui/icons';
import type {
  TripPlanPlaceAnswer,
  TripPlanPlaceChoice,
} from '../ai-command/TripCommandPlanPlaceLookup';
import './trip-plan-place-choices.css';

export function TripPlanPlaceChoices({
  choice,
  onSelect,
}: {
  choice: TripPlanPlaceChoice;
  onSelect: (answer: TripPlanPlaceAnswer) => void;
}) {
  const L = useL();
  const headingId = useId();
  const nameId = useId();
  const refinement = choice.refinement;
  const [query, setQuery] = useState(refinement?.query ?? '');
  const canSearch = refinement?.canSearch(query) ?? false;

  return (
    <section
      className="trip-ai-place-choices"
      aria-labelledby={headingId}
      aria-describedby={nameId}
    >
      <header className="trip-ai-place-choices-header">
        <span className="trip-ai-place-choices-icon">
          <LocationIcon />
        </span>
        <div>
          <h4 id={headingId}>
            {choice.kind === 'refine'
              ? L('place:mapSearchToolbar.description.noSearchResults')
              : L('common:action.select')}
          </h4>
          <p id={nameId}>{choice.name}</p>
        </div>
      </header>
      {choice.kind !== 'refine' && (
        <ul className="trip-ai-place-choices-list">
          {choice.candidates.map((candidate) => (
            <li key={candidate.id}>
              <Button
                className="trip-ai-place-choice"
                onClick={() => onSelect(candidate.id)}
              >
                <span className="trip-ai-place-choice-label">
                  <strong>{candidate.name}</strong>
                  {candidate.address && <small>{candidate.address}</small>}
                </span>
                <span
                  className="trip-ai-place-choice-chevron"
                  aria-hidden="true"
                />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {refinement && (
        <form
          className="trip-ai-place-refinement"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSearch) {
              onSelect(choice.kind === 'refine' ? query : { query });
            }
          }}
        >
          <input
            type="search"
            className="ui-field"
            aria-label={L('place:mapSearchToolbar.ariaLabel.searchPlace')}
            placeholder={L('place:mapSearchToolbar.ariaLabel.searchPlace')}
            value={query}
            maxLength={1024}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <Button type="submit" disabled={!canSearch}>
            {L('place:mapSearchToolbar.ariaLabel.search')}
          </Button>
        </form>
      )}
    </section>
  );
}
