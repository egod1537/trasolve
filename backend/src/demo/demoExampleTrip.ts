import type { TripInput, TripPlace } from '@trasolve/shared';

type DemoPlace = Omit<TripPlace, 'order'>;
type DemoDay = TripInput['days'][number];

const seoulStarterPlaces: readonly DemoPlace[] = [
  {
    id: 'seoul-station',
    placeId: 'ChIJlU6-zWiifDURBCDQ_VkAI7s',
    name: '서울역',
    location: { lat: 37.5540455, lng: 126.9708338 },
    time: '09:00',
    visitDurationMinutes: 30,
    orderLocked: true,
  },
  {
    id: 'hongdae',
    placeId: 'ChIJ4d9T2emYfDURGK_RrkTeN0o',
    name: '홍대입구',
    location: { lat: 37.557527, lng: 126.9244669 },
    visitDurationMinutes: 60,
  },
  {
    id: 'myeongdong',
    placeId: 'ChIJ_du5f_qifDURo58Y4M0dDfY',
    name: '명동',
    location: { lat: 37.560918, lng: 126.985865 },
    visitDurationMinutes: 60,
  },
  {
    id: 'mangwon-hangang-park',
    placeId: 'ChIJkfry2i-ZfDURdkxPeBp8x7Q',
    name: '망원한강공원',
    location: { lat: 37.5527919, lng: 126.8985613 },
    visitDurationMinutes: 60,
  },
  {
    id: 'gyeongbokgung',
    placeId: 'ChIJod7tSseifDUR9hXHLFNGMIs',
    name: '경복궁',
    location: { lat: 37.579617, lng: 126.977041 },
    visitDurationMinutes: 90,
  },
  {
    id: 'yeouido',
    placeId: 'ChIJkyjFLRaffDUR83w6PTvM0_c',
    name: '여의도',
    location: { lat: 37.52064, lng: 126.924838 },
    visitDurationMinutes: 60,
  },
  {
    id: 'n-seoul-tower',
    placeId: 'ChIJqWqOqFeifDURpYJ5LnxX-Fw',
    name: 'N서울타워',
    location: { lat: 37.5511694, lng: 126.9882266 },
    visitDurationMinutes: 60,
  },
  {
    id: 'namdaemun-market',
    placeId: 'ChIJfYjlFvWifDURYSDsoxYbN80',
    name: '남대문시장',
    location: { lat: 37.559277, lng: 126.9777029 },
    visitDurationMinutes: 60,
    orderLocked: true,
  },
];

const busanExamplePlaces: readonly DemoPlace[] = [
  {
    id: 'busan-station',
    placeId: 'ChIJVZuLL33paDUR9rDfjolmUXI',
    name: '부산역',
    location: { lat: 35.114495, lng: 129.03933 },
    time: '09:00',
    visitDurationMinutes: 30,
    orderLocked: true,
  },
  {
    id: 'gamcheon-culture-village',
    placeId: 'ChIJUToRo7fpaDURo_ZMItcBfpc',
    name: '감천문화마을',
    location: { lat: 35.0973935, lng: 129.0105921 },
    visitDurationMinutes: 75,
  },
  {
    id: 'jagalchi-market',
    placeId: 'ChIJudkrFArpaDURbbCzajeQs0c',
    name: '자갈치시장',
    location: { lat: 35.0966339, lng: 129.0307965 },
    visitDurationMinutes: 60,
  },
  {
    id: 'yongdusan-park',
    placeId: 'ChIJl8gXNgvpaDURP6m_S0gwF74',
    name: '용두산공원',
    location: { lat: 35.1006536, lng: 129.0326226 },
    visitDurationMinutes: 45,
  },
  {
    id: 'gwangalli-beach',
    placeId: 'ChIJQ7OamaDBaDURVqEEI6RLxXA',
    name: '광안리해수욕장',
    location: { lat: 35.1531794, lng: 129.1186609 },
    visitDurationMinutes: 60,
  },
  {
    id: 'dongbaekseom',
    placeId: 'ChIJx1nOTaiSaDUR17KMVq1KC28',
    name: '동백섬',
    location: { lat: 35.1545312, lng: 129.1525517 },
    visitDurationMinutes: 45,
  },
  {
    id: 'haeundae-beach',
    placeId: 'ChIJ4ewXD1yNaDURiE_HxWA8H8Q',
    name: '해운대해수욕장',
    location: { lat: 35.1586975, lng: 129.1603842 },
    visitDurationMinutes: 60,
    orderLocked: true,
  },
];

function createDemoDay(
  layer: Required<Pick<DemoDay, 'id' | 'title' | 'color'>>,
  places: readonly DemoPlace[],
): DemoDay {
  const orderedPlaces = places.map((place, index) => ({
    ...place,
    location: { ...place.location },
    order: index + 1,
  }));
  const polylines = orderedPlaces.slice(0, -1).map((place, index) => ({
    id: `${layer.id}-route-${index + 1}`,
    fromPlaceId: place.id,
    toPlaceId: orderedPlaces[index + 1]!.id,
    mode: 'transit' as const,
    order: index + 1,
  }));
  return {
    ...layer,
    places: orderedPlaces,
    polylines,
    layerItems: orderedPlaces.flatMap((place, index) => [
      { type: 'place' as const, id: place.id },
      ...(polylines[index]
        ? [{ type: 'polyline' as const, id: polylines[index].id }]
        : []),
    ]),
  };
}

export function createDemoStarterTrip(title: string): TripInput {
  return {
    title,
    days: [
      createDemoDay(
        { id: 'demo-day', title: '서울 예시 지도', color: '#2563eb' },
        seoulStarterPlaces,
      ),
      createDemoDay(
        { id: 'demo-busan', title: '부산 여행 예시 지도', color: '#0f766e' },
        busanExamplePlaces,
      ),
    ],
  };
}
