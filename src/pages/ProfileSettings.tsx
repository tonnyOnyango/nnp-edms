import { toTitleCase, toUnitCode } from '@/lib/textCase';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { PageHeader } from '@/components/common/PageHeader';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/hooks/use-toast';
import { Loader2, Save, Upload, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react';
import { SignatureCreator } from '@/components/common/SignatureCreator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useDepartments } from '@/hooks/useDepartments';
import { useIsCommitteeMember } from '@/hooks/useCommittees';

export default function ProfileSettings() {
  const { active: DEPARTMENTS, sectionsOf } = useDepartments();
  const { currentUser, activeRole, refreshProfile } = useAuth();
  const [fullName, setFullName] = useState('');
  const [pfNumber, setPfNumber] = useState('');
  const [department, setDepartment] = useState('');
  // Department as stored; once set, only a system admin may change it (Drive
  // folders are created per department, so a change misfiles documents).
  const [savedDepartment, setSavedDepartment] = useState('');
  // Section: chosen once by the trainer; after that only their HOD or the admin changes it.
  const [section, setSection] = useState('');
  const [savedSection, setSavedSection] = useState('');
  const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
  const [stampUrl, setStampUrl] = useState<string | null>(null);
  const [stampRequired, setStampRequired] = useState(true);
  const [uploadingSig, setUploadingSig] = useState(false);
  const [uploadingStamp, setUploadingStamp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const sigInputRef = useRef<HTMLInputElement>(null);
  const stampInputRef = useRef<HTMLInputElement>(null);

  const isApprover = currentUser?.roles.some(r => r === 'HOD' || r === 'DP_ACADEMICS' || r === 'IQA');
  // Committee members sign validation reports (signature only, no stamp).
  const onCommittee = useIsCommitteeMember();

  const resolvePreview = async (value: string | null): Promise<string | null> => {
    if (!value) return null;
    // Legacy public URL — use as-is
    if (/^https?:\/\//i.test(value) && value.includes('/storage/v1/object/public/')) return value;
    // Extract bare path from any signed/legacy URL, or treat value as bare path
    let path = value;
    const m = value.match(/\/storage\/v1\/object\/(?:public\/|sign\/)?signatures\/(.+?)(?:\?|$)/);
    if (m) path = decodeURIComponent(m[1]);
    else if (/^https?:\/\//i.test(value)) return value; // unknown URL, best-effort
    const { data } = await supabase.storage.from('signatures').createSignedUrl(path, 3600);
    return data?.signedUrl || null;
  };

  useEffect(() => {
    if (!currentUser) return;
    const fetchProfile = async () => {
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('user_id', currentUser.id)
        .single();
      if (data) {
        const d = data as unknown as Record<string, unknown>;
        setFullName((d.full_name as string) || '');
        setPfNumber((d.pf_number as string) || '');
        setDepartment((d.department as string) || '');
        setSavedDepartment((d.department as string) || '');
        setSection((d.section as string) || '');
        setSavedSection((d.section as string) || '');
        setSignatureUrl(await resolvePreview((d.signature_url as string) || null));
        setStampUrl(await resolvePreview((d.stamp_url as string) || null));
        setStampRequired(d.stamp_required !== false);
      }
      setInitialLoading(false);
    };
    fetchProfile();
  }, [currentUser]);

  const persistAsset = async (kind: 'signature' | 'stamp', blob: Blob, ext = 'png', contentType = 'image/png') => {
    if (!currentUser) return null;
    // Bucket is PRIVATE — store only the bare storage path. Previews use signed URLs.
    const path = `${currentUser.id}/${kind}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from('signatures')
      .upload(path, blob, { upsert: true, contentType });
    if (upErr) throw upErr;
    const updates = kind === 'signature'
      ? { signature_url: path }
      : { stamp_url: path };
    const { error: dbErr } = await supabase
      .from('profiles')
      .update(updates)
      .eq('user_id', currentUser.id);
    if (dbErr) throw dbErr;
    // Return a signed URL for immediate on-page preview.
    const { data: signed } = await supabase.storage.from('signatures').createSignedUrl(path, 3600);
    return signed?.signedUrl ? `${signed.signedUrl}&t=${Date.now()}` : path;
  };

  const handleUploadAsset = async (kind: 'signature' | 'stamp', file: File) => {
    const setUploading = kind === 'signature' ? setUploadingSig : setUploadingStamp;
    setUploading(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
      const cb = await persistAsset(kind, file, ext, file.type);
      if (kind === 'signature') setSignatureUrl(cb); else setStampUrl(cb);
      toast({ title: `${kind === 'signature' ? 'Signature' : 'Stamp'} updated` });
    } catch (e) {
      toast({ title: 'Upload failed', description: (e as Error).message, variant: 'destructive' });
    } finally { setUploading(false); }
  };

  const handleCreatedSignature = async (blob: Blob) => {
    setUploadingSig(true);
    try {
      const cb = await persistAsset('signature', blob, 'png', 'image/png');
      setSignatureUrl(cb);
      toast({ title: 'Signature saved' });
    } catch (e) {
      toast({ title: 'Save failed', description: (e as Error).message, variant: 'destructive' });
    } finally { setUploadingSig(false); }
  };

  const handleRemoveStamp = async () => {
    if (!currentUser) return;
    try {
      await supabase.from('profiles').update({ stamp_url: null }).eq('user_id', currentUser.id);
      setStampUrl(null);
      toast({ title: 'Stamp removed' });
    } catch (e) {
      toast({ title: 'Failed to remove stamp', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const handleToggleStampRequired = async (val: boolean) => {
    if (!currentUser) return;
    setStampRequired(val);
    await supabase
      .from('profiles')
      .update({ stamp_required: val } as never)
      .eq('user_id', currentUser.id);
    toast({ title: val ? 'Stamp now required' : 'Stamp now optional', description: val ? 'Approvals will need both signature and stamp.' : 'You can approve with just your signature.' });
  };

  const isSuperAdmin = !!currentUser?.roles.includes('SUPER_ADMIN');
  const departmentLocked = !isSuperAdmin && !!savedDepartment.trim();
  const sectionChoices = sectionsOf(department);
  const sectionLocked = !isSuperAdmin && !!savedSection.trim();
  const sectionChanged = !sectionLocked && section !== savedSection && sectionChoices.includes(section);

  const handleSave = async () => {
    if (!currentUser) return;
    setLoading(true);
    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: fullName,
        pf_number: pfNumber,
        ...(departmentLocked ? {} : { department }),
        ...(sectionChanged ? { section } : {}),
      } as never)
      .eq('user_id', currentUser.id);
    setLoading(false);
    if (error) toast({ title: 'Error', description: error.message, variant: 'destructive' });
    else {
      if (!departmentLocked) setSavedDepartment(department);
      if (sectionChanged) setSavedSection(section);
      void refreshProfile();
      toast({ title: 'Profile updated successfully' });
    }
  };

  if (initialLoading) {
    return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
  }

  // Approval readiness summary
  const sigReady = !!signatureUrl;
  const stampReady = !!stampUrl;
  const ready = sigReady && (!isApprover || !stampRequired || stampReady);

  return (
    <div className="space-y-4">
      <PageHeader title="Profile settings" subtitle="Update your personal information" />

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div>
            <Label>Email</Label>
            <Input value={currentUser?.email || ''} disabled className="mt-1 bg-muted" />
            <p className="text-xs text-muted-foreground mt-1">Email cannot be changed</p>
          </div>
          <div>
            <Label>Full name</Label>
            <Input value={fullName} onChange={e => setFullName(e.target.value)} onBlur={() => setFullName(toTitleCase(fullName))} placeholder="Your full name" className="mt-1" />
          </div>
          <div>
            <Label>PF Number</Label>
            <Input value={pfNumber} onChange={e => setPfNumber(e.target.value)} onBlur={() => setPfNumber(toUnitCode(pfNumber))} placeholder="PF001" className="mt-1" />
          </div>
          <div>
            <Label>Department</Label>
            {departmentLocked ? (
              <>
                <Input value={department} disabled className="mt-1 bg-muted" />
                <p className="text-xs text-muted-foreground mt-1">
                  Only the system administrator can change your department, because your Google Drive folders are organised by it.
                </p>
              </>
            ) : (
              <>
                <Select value={department || undefined} onValueChange={setDepartment}>
                  <SelectTrigger className="mt-1"><SelectValue placeholder="Choose your department" /></SelectTrigger>
                  <SelectContent>
                    {/* Keep a legacy value visible if it isn't in the official list. */}
                    {department && !DEPARTMENTS.includes(department) && <SelectItem value={department}>{department}</SelectItem>}
                    {DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
                {!isSuperAdmin && (
                  <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                    Choose carefully: once saved, only the system administrator can change it.
                  </p>
                )}
              </>
            )}
          </div>
          {sectionChoices.length > 0 && (
            <div>
              <Label>Section</Label>
              {sectionLocked ? (
                <>
                  <Input value={section} disabled className="mt-1 bg-muted" />
                  <p className="text-xs text-muted-foreground mt-1">
                    Your HOD or the system administrator can change your section.
                  </p>
                </>
              ) : (
                <>
                  <Select value={section || undefined} onValueChange={setSection}>
                    <SelectTrigger className="mt-1"><SelectValue placeholder="Choose your section" /></SelectTrigger>
                    <SelectContent>
                      {sectionChoices.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {!isSuperAdmin && (
                    <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                      Your department has sections. Once saved, only your HOD or the system administrator can change it.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          {(currentUser?.hodDepartments.length ?? 0) > 1 && (
            <div>
              <Label>Departments you head</Label>
              <p className="mt-1 text-sm">{currentUser?.hodDepartments.join(', ')}</p>
              <p className="text-xs text-muted-foreground mt-1">Assigned by the system administrator. Each department's records stay separate.</p>
            </div>
          )}
          <div>
            <Label>Roles</Label>
            <div className="flex flex-wrap gap-1 mt-1">
              {currentUser?.roles.map(role => (
                <Badge key={role} variant={role === activeRole ? 'default' : 'secondary'}>{role}</Badge>
              ))}
            </div>
          </div>
          <Button onClick={handleSave} disabled={loading} className="w-full touch-target gap-2">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Changes
          </Button>
        </CardContent>
      </Card>

      {(isApprover || onCommittee) && (
        <Card>
          <CardContent className="pt-6 space-y-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-sm">{isApprover ? 'Signature & Stamp' : 'Signature'}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {isApprover ? 'Used when you approve, verify, or archive documents.' : ''}
                  {onCommittee ? `${isApprover ? ' Also placed' : 'Placed'} on the validation reports of your committee's sittings, once you confirm them.` : ''}
                </p>
              </div>
              {ready ? (
                <Badge variant="default" className="gap-1"><CheckCircle2 className="w-3 h-3" /> Ready</Badge>
              ) : (
                <Badge variant="destructive" className="gap-1"><AlertCircle className="w-3 h-3" /> Needs setup</Badge>
              )}
            </div>

            {/* Signature — upload, draw, or type */}
            <div className="space-y-2">
              <Label>Signature</Label>
              <Tabs defaultValue="upload">
                <TabsList className="w-full">
                  <TabsTrigger value="upload" className="flex-1">Upload image</TabsTrigger>
                  <TabsTrigger value="create" className="flex-1">Draw or type</TabsTrigger>
                </TabsList>
                <TabsContent value="upload" className="pt-3">
                  <div className="flex items-center gap-3">
                    <div className="w-32 h-16 rounded border border-border bg-muted flex items-center justify-center overflow-hidden">
                      {signatureUrl ? (
                        <img src={signatureUrl} alt="signature" className="max-h-full max-w-full object-contain" />
                      ) : (
                        <span className="text-[0.6875rem] text-muted-foreground">No signature</span>
                      )}
                    </div>
                    <input
                      ref={sigInputRef}
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && handleUploadAsset('signature', e.target.files[0])}
                    />
                    <Button variant="outline" size="sm" disabled={uploadingSig} onClick={() => sigInputRef.current?.click()} className="gap-1">
                      {uploadingSig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      {signatureUrl ? 'Replace' : 'Upload'}
                    </Button>
                  </div>
                  <p className="text-[0.6875rem] text-muted-foreground mt-2">Transparent PNG recommended for cleanest embedding.</p>
                </TabsContent>
                <TabsContent value="create" className="pt-3">
                  <SignatureCreator defaultName={fullName} onSave={handleCreatedSignature} saving={uploadingSig} />
                </TabsContent>
              </Tabs>
              {signatureUrl && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-[0.6875rem] text-muted-foreground">Current preview:</span>
                  <img src={signatureUrl} alt="current sig" className="h-8 max-w-[140px] object-contain bg-white rounded border" />
                </div>
              )}
            </div>

            {/* Stamp settings — per-document-type policy controls when stamp is mandatory.
                The approver can still upload/replace/remove a stamp image. */}
            {isApprover && <div className="space-y-2 border-t pt-4">
              <div className="flex items-center justify-between gap-2">
                <Label className="flex flex-col">
                  <span>Use signature-only when policy allows</span>
                  <span className="text-[0.6875rem] font-normal text-muted-foreground">
                    Super Admin sets per-document-type rules. When a document type allows it and this is on, your approvals skip the stamp.
                  </span>
                </Label>
                <Switch checked={!stampRequired} onCheckedChange={(v) => handleToggleStampRequired(!v)} />
              </div>

              <div className="flex items-center gap-3 pt-1">
                <div className="w-20 h-20 rounded border border-border bg-muted flex items-center justify-center overflow-hidden">
                  {stampUrl ? (
                    <img src={stampUrl} alt="stamp" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-[0.6875rem] text-muted-foreground">No stamp</span>
                  )}
                </div>
                <input
                  ref={stampInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleUploadAsset('stamp', e.target.files[0])}
                />
                <Button variant="outline" size="sm" disabled={uploadingStamp} onClick={() => stampInputRef.current?.click()} className="gap-1">
                  {uploadingStamp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  {stampUrl ? 'Replace' : 'Upload'}
                </Button>
                {stampUrl && (
                  <Button variant="ghost" size="sm" onClick={handleRemoveStamp} className="gap-1 text-destructive">
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </Button>
                )}
              </div>
              <p className="text-[0.6875rem] text-muted-foreground">
                Document types that require a stamp will still need one regardless of this toggle.
              </p>
            </div>}

            {!ready && (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-xs p-2">
                {!sigReady
                  ? (isApprover ? 'Add a signature to unlock the “Sign & Approve” action. Quick Verify uses it too.'
                    : 'Add your signature. Without it, validation reports show your name and the date you confirmed.')
                  : 'Upload a stamp — some document types require one. Super Admin can allow signature-only per document type in Approval Policies.'}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
