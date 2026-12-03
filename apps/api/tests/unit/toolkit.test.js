import { describe, expect, it } from 'vitest';
import { orderAndPage } from '../../src/core/http/toolkit.js';

describe('orderAndPage', () => {
  const SORT = { id: 'r.Id', created: 'r.CreatedAt' };

  it('adds the tie-breaker after the sort column', () => {
    const { clause, params } = orderAndPage({ page: 3, pageSize: 25, sort: 'created', order: 'desc' }, SORT, 'r.Id');
    expect(clause).toBe('ORDER BY r.CreatedAt DESC, r.Id DESC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY');
    expect(params).toEqual({ offset: 50, limit: 25 });
  });

  it('never lists the same column twice (SQL Server error 169)', () => {
    const { clause } = orderAndPage({ page: 1, pageSize: 25, sort: 'id', order: 'asc' }, SORT, 'r.Id');
    expect(clause).toBe('ORDER BY r.Id ASC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY');
  });

  it('rejects columns that are not allow-listed', () => {
    expect(() => orderAndPage({ page: 1, pageSize: 25, sort: 'Name; DROP TABLE x', order: 'asc' }, SORT)).toThrow(/Cannot sort/);
  });
});
