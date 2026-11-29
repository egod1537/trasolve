import { matchesLayoutMaxWidth } from '@/shared/config/mobileLayout';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ANALYTICS_SCREENS,
  ANALYTICS_TARGETS,
  type PlaceAutocompleteRequest,
  type PlaceAutocompleteSuggestion,
  type PlaceDetails,
} from '@trasolve/shared';
import { getPlace, searchPlaces } from '@/shared/api/places';
import { PlaceSearchResults, type SearchStatus } from './PlaceSearchResults';
import '@/features/place-editor/ui/map-toolbar.css';
import { useL } from '@/shared/i18n';
import { screenView, trackEvent } from '@/shared/analytics';
import {
  useGuidedPlaceSearch,
  type GuidedPlaceSearch,
} from '../model/useGuidedPlaceSearch';

type SearchBias = PlaceAutocompleteRequest['locationBias'];

const SEARCH_DEBOUNCE_MS = 300;

type Props = {
  aiOpen: boolean;
  quickSearchShortcutLabel: string;
  getSearchBias: () => SearchBias;
  onOpenQuickSearch: () => void;
  onSelectPlace: (place: PlaceDetails) => void;
  showQuickSearch?: boolean;
  guidedSearch?: GuidedPlaceSearch;
};

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={path} />
    </svg>
  );
}

export const MapSearchToolbar = memo(function MapSearchToolbar({
  aiOpen,
  quickSearchShortcutLabel,
  getSearchBias,
  onOpenQuickSearch,
  onSelectPlace,
  showQuickSearch = true,
  guidedSearch,
}: Props) {
  const L = useL();
  const [draftQuery, setQuery] = useState('');
  const query = guidedSearch?.query ?? draftQuery;
  const [searchStatus, setSearchStatus] = useState<SearchStatus>('idle');
  const [searchError, setSearchError] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceAutocompleteSuggestion[]>(
    [],
  );
  const [activeIndex, setActiveIndex] = useState(-1);
  const resultsId = useId();
  const searchRootRef = useRef<HTMLDivElement>(null);
  const searchRequestRef = useRef<AbortController | null>(null);
  const detailsRequestRef = useRef<AbortController | null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const skipNextQuerySearchRef = useRef(false);
  const dropdownOpen = searchStatus !== 'idle';

  const clearSearchDebounce = useCallback(() => {
    if (debounceTimerRef.current === null) {
      return;
    }
    window.clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = null;
  }, []);

  const closeResults = useCallback(() => {
    clearSearchDebounce();
    searchRequestRef.current?.abort();
    searchRequestRef.current = null;
    detailsRequestRef.current?.abort();
    detailsRequestRef.current = null;
    sessionTokenRef.current = null;
    setActiveIndex(-1);
    setSuggestions([]);
    setSearchError('');
    setSearchStatus('idle');
  }, [clearSearchDebounce]);

  const searchAutocomplete = useCallback(
    async (input: string) => {
      clearSearchDebounce();
      searchRequestRef.current?.abort();
      detailsRequestRef.current?.abort();
      detailsRequestRef.current = null;
      setActiveIndex(-1);
      setSuggestions([]);
      setSearchError('');

      const request = new AbortController();
      const sessionToken = sessionTokenRef.current ?? crypto.randomUUID();
      sessionTokenRef.current = sessionToken;
      searchRequestRef.current = request;
      setSearchStatus('loading');
      screenView(ANALYTICS_SCREENS.placeSearch);
      try {
        const result = await searchPlaces(input, {
          sessionToken,
          locationBias: getSearchBias(),
          signal: request.signal,
        });
        if (request.signal.aborted || searchRequestRef.current !== request) {
          return;
        }
        searchRequestRef.current = null;
        setSuggestions(result.suggestions.slice(0, 8));
        setSearchStatus('ready');
      } catch {
        if (request.signal.aborted || searchRequestRef.current !== request) {
          return;
        }
        searchRequestRef.current = null;
        setSearchStatus('error');
        setSearchError(
          L(
            'place:mapSearchToolbar.searchAutocomplete.text.locationSearchFailedTryAgain',
          ),
        );
      }
    },
    [clearSearchDebounce, getSearchBias, L],
  );

  useEffect(() => {
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (guidedSearch) {
        return;
      }
      if (
        event.target instanceof Node &&
        !searchRootRef.current?.contains(event.target)
      ) {
        closeResults();
        if (matchesLayoutMaxWidth(760)) {
          searchRootRef.current?.querySelector('input')?.blur();
        }
      }
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    return () =>
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
  }, [closeResults, guidedSearch]);

  useEffect(
    () => () => {
      clearSearchDebounce();
      searchRequestRef.current?.abort();
      detailsRequestRef.current?.abort();
    },
    [clearSearchDebounce],
  );

  useEffect(() => {
    if (skipNextQuerySearchRef.current) {
      skipNextQuerySearchRef.current = false;
      return;
    }
    const input = query.trim();
    if (input.length < 2) {
      clearSearchDebounce();
      searchRequestRef.current?.abort();
      searchRequestRef.current = null;
      sessionTokenRef.current = null;
      return;
    }

    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void searchAutocomplete(input);
    }, SEARCH_DEBOUNCE_MS);
    return clearSearchDebounce;
  }, [clearSearchDebounce, query, searchAutocomplete]);

  const runSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    trackEvent({
      eventType: 'button_click',
      screen: ANALYTICS_SCREENS.mapWorkspace,
      target: ANALYTICS_TARGETS.placeSearch,
    });
    const input = query.trim();
    clearSearchDebounce();
    searchRequestRef.current?.abort();
    if (input.length < 2) {
      searchRequestRef.current = null;
      detailsRequestRef.current?.abort();
      detailsRequestRef.current = null;
      sessionTokenRef.current = null;
      setActiveIndex(-1);
      setSuggestions([]);
      setSearchStatus('error');
      setSearchError(
        L('place:mapSearchToolbar.runSearch.text.enterAtLeastTwoCharactersAs'),
      );
      return;
    }
    void searchAutocomplete(input);
  };

  const selectSuggestion = async (suggestion: PlaceAutocompleteSuggestion) => {
    trackEvent({
      eventType: 'button_click',
      screen: ANALYTICS_SCREENS.placeSearch,
      target: ANALYTICS_TARGETS.placeSelect,
    });
    searchRequestRef.current?.abort();
    searchRequestRef.current = null;
    clearSearchDebounce();
    detailsRequestRef.current?.abort();
    const request = new AbortController();
    detailsRequestRef.current = request;
    setSearchStatus('selecting');
    setSearchError('');
    try {
      const place = await getPlace(suggestion.placeId, {
        sessionToken: sessionTokenRef.current ?? undefined,
        signal: request.signal,
      });
      if (request.signal.aborted || detailsRequestRef.current !== request) {
        return;
      }
      detailsRequestRef.current = null;
      sessionTokenRef.current = null;
      onSelectPlace(place);
      if (matchesLayoutMaxWidth(760)) {
        searchRootRef.current?.querySelector('input')?.blur();
      }
      if (place.name !== query) {
        skipNextQuerySearchRef.current = true;
        setQuery(place.name);
      }
      setActiveIndex(-1);
      setSuggestions([]);
      setSearchStatus('idle');
    } catch {
      if (request.signal.aborted || detailsRequestRef.current !== request) {
        return;
      }
      detailsRequestRef.current = null;
      setSearchStatus('error');
      setSearchError(
        L(
          'place:mapSearchToolbar.selectSuggestion.text.failedLoadLocationInformationSelectAgain',
        ),
      );
    }
  };

  const handleSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const { key, nativeEvent, altKey, ctrlKey, metaKey } = event;
    if (
      nativeEvent.isComposing ||
      altKey ||
      ctrlKey ||
      metaKey ||
      searchStatus === 'selecting' ||
      !suggestions.length
    ) {
      return;
    }
    const selected = suggestions[activeIndex];
    if (key === 'Enter' && selected) {
      event.preventDefault();
      void selectSuggestion(selected);
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      const step = key === 'ArrowDown' ? 1 : -1;
      const last = suggestions.length - 1;
      const next = selected
        ? (activeIndex + step + suggestions.length) % suggestions.length
        : step === 1
          ? 0
          : last;
      setActiveIndex(next);
      document
        .getElementById(`${resultsId}-${next}`)
        ?.scrollIntoView({ block: 'nearest' });
    }
  };

  useGuidedPlaceSearch(
    guidedSearch,
    searchStatus,
    suggestions,
    selectSuggestion,
    closeResults,
  );

  return (
    <div className="map-toolbar-positioner" data-ai-open={aiOpen}>
      <div
        className="map-toolbar"
        role="search"
        aria-label={L('place:mapSearchToolbar.ariaLabel.mapPlaceSearch')}
      >
        <div className="map-toolbar-search-line">
          <div
            ref={searchRootRef}
            className="map-toolbar-search-root"
            data-tutorial="place-search"
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              closeResults();
              if (matchesLayoutMaxWidth(760)) {
                searchRootRef.current?.querySelector('input')?.blur();
              }
            }}
          >
            <form
              className="map-toolbar-search"
              aria-busy={
                searchStatus === 'loading' || searchStatus === 'selecting'
              }
              onSubmit={(event) => void runSearch(event)}
            >
              <input
                type="search"
                role="combobox"
                aria-autocomplete="list"
                aria-controls={dropdownOpen ? resultsId : undefined}
                aria-expanded={dropdownOpen}
                aria-activedescendant={
                  searchStatus !== 'selecting' && suggestions[activeIndex]
                    ? `${resultsId}-${activeIndex}`
                    : undefined
                }
                aria-label={L('place:mapSearchToolbar.ariaLabel.searchPlace')}
                placeholder={L('place:mapSearchToolbar.ariaLabel.searchPlace')}
                value={query}
                readOnly={Boolean(guidedSearch)}
                onKeyDown={handleSearchKey}
                onChange={(event) => {
                  const nextQuery = event.target.value;
                  clearSearchDebounce();
                  searchRequestRef.current?.abort();
                  searchRequestRef.current = null;
                  detailsRequestRef.current?.abort();
                  detailsRequestRef.current = null;
                  setQuery(nextQuery);
                  setActiveIndex(-1);
                  setSuggestions([]);
                  setSearchError('');
                  setSearchStatus('idle');
                  if (nextQuery.trim().length < 2) {
                    sessionTokenRef.current = null;
                  }
                }}
              />
              <button
                type="submit"
                data-analytics-id={ANALYTICS_TARGETS.placeSearch}
                data-analytics-screen={ANALYTICS_SCREENS.mapWorkspace}
                aria-label={L('place:mapSearchToolbar.ariaLabel.search')}
                title={L('place:mapSearchToolbar.ariaLabel.searchPlace')}
                disabled={
                  searchStatus === 'loading' || searchStatus === 'selecting'
                }
              >
                <Icon path="M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6" />
              </button>
            </form>
            {dropdownOpen && (
              <PlaceSearchResults
                id={resultsId}
                activeIndex={searchStatus === 'selecting' ? -1 : activeIndex}
                status={searchStatus}
                error={searchError}
                suggestions={suggestions}
                onSelect={selectSuggestion}
              />
            )}
          </div>
          {showQuickSearch ? (
            <button
              type="button"
              className="map-toolbar-quick-search-trigger"
              aria-label={L(
                'place:mapSearchToolbar.ariaLabel.openQuickSearch',
                { quickSearchShortcutLabel: quickSearchShortcutLabel },
              )}
              title={L('place:mapSearchToolbar.tooltip.quickSearch', {
                quickSearchShortcutLabel: quickSearchShortcutLabel,
              })}
              onClick={onOpenQuickSearch}
            >
              <Icon path="M5 6h14M5 12h9M5 18h6" />
              <kbd>{quickSearchShortcutLabel}</kbd>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
});
