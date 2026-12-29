/**
 * My profile in live mode (review of eeab479, item 1): every value comes from the server (/auth/me employeeProfile,
 * master labels, /me/preferences, /me/notification-preferences) — never from the sample workspace, whose template
 * person has another grade, work mode and joining date, and whose "Save" only changed the browser copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { masterOptionsApi } from '@/features/studio/api';
import { ApiError } from '@/api/errors';
import { mePreferencesApi, notificationsApi } from '@/features/fieldwork/api';
import { securityApi } from '@/features/security/api';
import { enterLiveMode, leaveLiveMode } from '@/test/liveMode';
import ProfilePage from './Profile';

const values = (rows: [string, string][]) => ({
  listKey: 'x',
  values: rows.map(([code, en], i) => ({ id: `v${i}`, code, labels: { en }, color: null, metadata: {}, parentValueId: null, parentCode: null, sortOrder: i })),
});
const MASTERS: Record<string, [string, string][]> = {
  department: [['FIELD_SALES', 'Field Sales']],
  designation: [['AREA_LEAD', 'Area Lead']],
  grade: [['G4', 'Grade 4']],
  employment_type: [['PERMANENT', 'Permanent']],
};

beforeEach(() => {
  enterLiveMode(['mobile.access'], {
    employeeProfile: {
      departmentCode: 'FIELD_SALES',
      designationCode: 'AREA_LEAD',
      gradeCode: 'G4',
      employmentTypeCode: 'PERMANENT',
      joiningDate: '2021-06-14',
      team: { id: 'tm1', name: 'Team Nashik' },
      territory: null,
      manager: { id: 'm1', name: 'Rohan Mehta' },
      correctionRequest: null,
    },
  });
  vi.spyOn(masterOptionsApi, 'values').mockImplementation(async (key: string) => values(MASTERS[key] ?? []) as never);
  vi.spyOn(notificationsApi, 'preferences').mockResolvedValue({
    version: 2,
    quietHours: { start: '21:00', end: '08:00', editable: false },
    events: [{ eventCode: 'task.assigned', labels: { en: 'Task assigned to me' }, mandatory: false, channels: [{ channel: 'PUSH', available: true, enabled: true, locked: false }] }],
  } as never);
  vi.spyOn(mePreferencesApi, 'get').mockResolvedValue(prefs('mr'));
  // Every call the page makes is answered here: an unanswered one would reach the sample mock without a token.
  vi.spyOn(securityApi, 'mySessions').mockResolvedValue([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  leaveLiveMode();
});

/** `MePreferences`: my language, the organization's languages (en, hi, mr unless given) and its default (en). */
const prefs = (language: string | null, languages = ['en', 'hi', 'mr']) => ({ language, languages, defaultLanguage: 'en' });

const page = () =>
  render(
    <MemoryRouter>
      <ProfilePage />
    </MemoryRouter>,
  );

describe('my profile, live mode', () => {
  it('shows the person as the server knows them, and nothing from the sample template', async () => {
    page();
    expect(await screen.findByText('Field Sales')).toBeTruthy();
    expect(screen.getByText('Area Lead')).toBeTruthy();
    expect(screen.getByText('Grade 4')).toBeTruthy();
    expect(screen.getByText('Permanent')).toBeTruthy();
    expect(screen.getByText('Team Nashik')).toBeTruthy();
    expect(screen.getByText('Rohan Mehta')).toBeTruthy();
    expect(screen.getByTestId('profile-joined').textContent).toBe('14/06/2021');
    expect(screen.getByText('Regional lead')).toBeTruthy();
    // not sent by the server: not shown (sample template values before)
    for (const label of ['Work mode', 'City', 'Shift', 'Leave balances']) expect(screen.queryByText(label)).toBeNull();
  });

  it('the language is the server one and saving sends it to the server', async () => {
    const save = vi.spyOn(mePreferencesApi, 'set').mockResolvedValue(prefs('hi'));
    page();
    const select = (await screen.findByTestId('profile-language')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('mr'));
    fireEvent.change(select, { target: { value: 'hi' } });
    fireEvent.click(screen.getByTestId('profile-language-save'));
    await waitFor(() => expect(save).toHaveBeenCalledWith('hi'));
  });

  it('after saving, the answer of the save is shown, without a second read (review of 83b947a S8)', async () => {
    // the server normalises: the saved language comes back as the organization default (null), with a new list
    vi.spyOn(mePreferencesApi, 'set').mockResolvedValue(prefs(null, ['en', 'hi', 'mr', 'ta']));
    page();
    const select = (await screen.findByTestId('profile-language')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('mr'));
    fireEvent.change(select, { target: { value: 'hi' } });
    fireEvent.click(screen.getByTestId('profile-language-save'));
    await waitFor(() => expect(select.value).toBe(''));
    expect([...select.options].map((o) => o.value)).toContain('ta');
    expect(mePreferencesApi.get).toHaveBeenCalledTimes(1);
  });

  it('the choices are the languages the organization offers; a saved one no longer offered stays, marked', async () => {
    vi.mocked(mePreferencesApi.get).mockResolvedValue(prefs('mr', ['en', 'hi']));
    page();
    const select = (await screen.findByTestId('profile-language')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('mr'));
    expect([...select.options].map((o) => o.textContent)).toEqual(['Organization default (English)', 'English', 'Hindi', 'Marathi (no longer offered)']);
  });

  it('a language the organization does not offer is refused in words', async () => {
    vi.spyOn(mePreferencesApi, 'set').mockRejectedValue(
      new ApiError({ code: 'VALIDATION_FAILED', message: 'Invalid request', status: 400, details: [{ path: 'language', code: 'NOT_IN_LANGUAGES', params: { languages: ['en'] } }] }),
    );
    page();
    const select = (await screen.findByTestId('profile-language')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('mr'));
    fireEvent.change(select, { target: { value: 'hi' } });
    fireEvent.click(screen.getByTestId('profile-language-save'));
    expect(await screen.findByText(/Your organization does not offer this language/)).toBeTruthy();
  });

  it('notification choices and quiet hours are the server ones', async () => {
    page();
    expect(await screen.findByText('Task assigned to me')).toBeTruthy();
    expect(screen.getByTestId('p9-prefs')).toBeTruthy();
  });
});

describe('while a save runs (review of 9e7203e)', () => {
  it('the language and the notification choices are locked, so nothing is changed that the answer would drop', async () => {
    let doneLang!: (v: ReturnType<typeof prefs>) => void;
    vi.spyOn(mePreferencesApi, 'set').mockReturnValue(new Promise((r) => (doneLang = r)));
    let donePrefs!: (v: unknown) => void;
    vi.spyOn(notificationsApi, 'savePreferences').mockReturnValue(new Promise((r) => (donePrefs = r)) as never);
    page();
    const select = (await screen.findByTestId('profile-language')) as HTMLSelectElement;
    const box = (await screen.findByRole('checkbox', { name: /Task assigned to me/ })) as HTMLInputElement;
    fireEvent.change(select, { target: { value: 'hi' } });
    fireEvent.click(screen.getByTestId('profile-language-save'));
    await waitFor(() => expect(select.matches(':disabled')).toBe(true));
    fireEvent.click(box);
    fireEvent.click(screen.getByTestId('p9-prefs-save'));
    await waitFor(() => expect(box.matches(':disabled')).toBe(true));
    doneLang(prefs('hi'));
    donePrefs({ version: 3, quietHours: { start: '21:00', end: '08:00', editable: false }, events: [] });
    await waitFor(() => expect(select.matches(':disabled')).toBe(false));
  });

  it('a language that cannot be loaded says so and offers to try again', async () => {
    const get = vi.mocked(mePreferencesApi.get);
    get.mockRejectedValueOnce(new Error('down'));
    page();
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByTestId('profile-language')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(2);
  });
});
