// /profile: the user's own name, phone and language, and what their account gives access to.
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Locale } from '@voyage/shared';
import { Alert, ApiError, Button, Card, DescriptionList, Field, FormGrid, Input, LANGS, LANG_NAMES, PageHeader, Segmented, StatusPill, useErrorText, useI18n, useToast } from '@voyage/ui';
import { api } from '../api';
import { useAuth } from '../auth';
import { usePageTitle } from '../title';

/** The answer of PATCH /api/auth/me. */
interface Profile {
  id: string;
  email: string;
  full_name: string;
  locale: Locale;
  phone: string | null;
}

const NAME_MIN = 2;
const NAME_MAX = 120;
const PHONE_MAX = 40;

export function ProfilePage() {
  const { t, lang, setLang } = useI18n();
  const { user, agency, branches, branchIds, updateUser } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const say = useErrorText();
  usePageTitle(t('shell.profile.title'));

  // GET /auth/me does not carry the phone number. PATCH /auth/me with nothing to change answers the whole
  // profile and changes nothing, so it is the read used here.
  const profileKey = ['auth', 'profile', user.id] as const;
  const profile = useQuery({ queryKey: profileKey, queryFn: () => api.patch<Profile>('/auth/me', {}), staleTime: Infinity });

  const [name, setName] = useState(user.full_name);
  /** null until the person types: the saved number shows. */
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ name?: string; phone?: string }>({});
  const phone = phoneDraft ?? profile.data?.phone ?? '';
  const phoneKnown = profile.data !== undefined;

  const save = useMutation({
    mutationFn: (body: { full_name: string; phone?: string | null }) => api.patch<Profile>('/auth/me', body),
    onSuccess: (row) => {
      updateUser({ full_name: row.full_name });
      queryClient.setQueryData(profileKey, row);
      setName(row.full_name);
      setPhoneDraft(null);
      toast.success(t('common.saved'));
    },
    onError: (error) => {
      const fields = error instanceof ApiError ? error.fieldErrors : {};
      if (fields.full_name || fields.phone) setProblems({ name: fields.full_name ? 'shell.profile.name_invalid' : undefined, phone: fields.phone ? 'shell.profile.phone_invalid' : undefined });
      else toast.error(error);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const fullName = name.trim();
    const number = phone.trim();
    const found: { name?: string; phone?: string } = {};
    if (fullName.length < NAME_MIN || fullName.length > NAME_MAX) found.name = 'shell.profile.name_invalid';
    if (number.length > PHONE_MAX) found.phone = 'shell.profile.phone_invalid';
    setProblems(found);
    if (found.name || found.phone) return;
    // The phone is only sent when the saved one is known: a failed load must never wipe it.
    save.mutate(phoneKnown ? { full_name: fullName, phone: number === '' ? null : number } : { full_name: fullName });
  };

  const allowedBranches = branchIds === null ? branches.filter((branch) => branch.is_active) : branches.filter((branch) => branchIds.includes(branch.id));

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader title={t('shell.profile.title')} subtitle={t('shell.profile.subtitle')} />

      <Card title={t('shell.profile.details')}>
        <form className="bv-stack" onSubmit={submit} noValidate>
          {profile.isError ? <Alert tone="warn">{`${t('shell.profile.phone_unavailable')} ${say(profile.error)}`}</Alert> : null}
          <FormGrid columns={2}>
            <Field label={t('common.full_name')} error={problems.name ? t(problems.name) : undefined} required>
              <Input
                name="full_name"
                autoComplete="name"
                maxLength={NAME_MAX}
                value={name}
                onValueChange={(value) => {
                  setName(value);
                  setProblems((before) => ({ ...before, name: undefined }));
                }}
              />
            </Field>
            <Field label={t('common.phone')} error={problems.phone ? t(problems.phone) : undefined}>
              <Input
                type="tel"
                name="phone"
                dir="ltr"
                inputMode="tel"
                autoComplete="tel"
                maxLength={PHONE_MAX}
                disabled={!phoneKnown}
                value={phone}
                onValueChange={(value) => {
                  setPhoneDraft(value);
                  setProblems((before) => ({ ...before, phone: undefined }));
                }}
              />
            </Field>
            <Field label={t('common.language')} hint={t('shell.profile.language_hint')} group span="full">
              <Segmented options={LANGS.map((value) => ({ value, label: LANG_NAMES[value] }))} value={lang} onChange={setLang} />
            </Field>
          </FormGrid>
          <div className="bv-row bv-row--end">
            <Button type="submit" variant="primary" icon="save" loading={save.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Card>

      <Card title={t('shell.profile.account')}>
        <DescriptionList
          items={[
            { label: t('common.email'), value: <span dir="ltr">{user.email}</span> },
            { label: t('shell.profile.agency'), value: agency.trade_name },
            {
              label: t('shell.profile.branches'),
              wide: true,
              value:
                branchIds === null && allowedBranches.length !== 1 ? (
                  t('shell.profile.all_branches')
                ) : (
                  <span className="bv-row">
                    {allowedBranches.map((branch) => (
                      <StatusPill key={branch.id} tone={branch.is_head_office ? 'info' : 'neutral'} icon="branch">
                        {branch.is_head_office ? `${branch.name} · ${t('shell.profile.head_office')}` : branch.name}
                      </StatusPill>
                    ))}
                  </span>
                ),
            },
          ]}
        />
      </Card>

      <Card title={t('shell.profile.security')}>
        <div className="bv-row bv-row--between">
          <p className="bv-muted bv-grow">{t('shell.profile.password_text')}</p>
          <Button to="/change-password" icon="key">
            {t('shell.user.change_password')}
          </Button>
        </div>
      </Card>
    </div>
  );
}
