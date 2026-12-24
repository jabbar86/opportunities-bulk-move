// Keyset position in a stage listing: the last row's created_at and pid.
// createdAt is kept as Postgres text, not a JS Date, because timestamptz has
// microsecond precision and a Date would round it to milliseconds, making the
// next page skip or repeat rows.
export interface PageCursor {
  createdAt: string;
  opportunitiesPid: string;
}
