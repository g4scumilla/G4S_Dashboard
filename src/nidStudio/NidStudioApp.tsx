import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import html2canvas from 'html2canvas';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Database,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  ImagePlus,
  LayoutDashboard,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { NidCardMockup } from './NidCardMockup.tsx';
import {
  BLOOD_GROUP_OPTIONS,
  EMPTY_FORM_VALUES,
  FICTIONAL_PRESETS,
  GENDER_OPTIONS,
  type BloodGroupOption,
  type DemoCardFormErrors,
  type DemoCardFormValues,
  type DemoCardRecord,
  type GenderOption,
  compressImageFile,
  createSeedRecords,
  formatDisplayDate,
  formatTimestamp,
  generateFictionalId,
  loadStoredRecords,
  saveStoredRecords,
  validateDemoCardForm,
} from './types.ts';

type ActiveTab = 'dashboard' | 'form' | 'preview' | 'records';

interface NoticeState {
  text: string;
  tone: 'info' | 'success' | 'error';
}

export const NidStudioApp: React.FC = () => {
  const [records, setRecords] = useState<DemoCardRecord[]>(() => loadStoredRecords());
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<DemoCardFormValues>(() => ({
    ...EMPTY_FORM_VALUES,
    fictionalIdNumber: generateFictionalId(),
  }));
  const [formErrors, setFormErrors] = useState<DemoCardFormErrors>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'front' | 'back' | 'both' | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const quickPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const frontCardRef = useRef<HTMLDivElement | null>(null);
  const backCardRef = useRef<HTMLDivElement | null>(null);
  const bothCardsRef = useRef<HTMLDivElement | null>(null);

  const showNotice = useCallback((text: string, tone: NoticeState['tone'] = 'info') => {
    setNotice({ text, tone });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const persistRecords = useCallback(
    (next: DemoCardRecord[]) => {
      setRecords(next);
      const ok = saveStoredRecords(next);
      if (!ok) {
        showNotice(
          'Browser storage is full. Try removing old demo cards or using a smaller photo.',
          'error'
        );
      }
    },
    [showNotice]
  );

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return records;
    return records.filter((rec) =>
      [
        rec.fullNameEn,
        rec.fullNameBn,
        rec.fictionalIdNumber,
        rec.occupation,
        rec.presentAddress,
        rec.permanentAddress,
        rec.bloodGroup,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [records, searchQuery]);

  const recentRecords = useMemo(() => records.slice(0, 4), [records]);
  const withPhotoCount = useMemo(
    () => records.filter((rec) => Boolean(rec.photoDataUrl)).length,
    [records]
  );
  const latestCreatedLabel = useMemo(() => {
    if (records.length === 0) return '—';
    return formatTimestamp(records[0].updatedAt || records[0].createdAt);
  }, [records]);

  const updateField = <K extends keyof DemoCardFormValues>(
    field: K,
    value: DemoCardFormValues[K]
  ) => {
    setFormValues((prev) => ({ ...prev, [field]: value }));
    if (formErrors[field]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleStartNew = () => {
    setEditingId(null);
    setFormValues({
      ...EMPTY_FORM_VALUES,
      fictionalIdNumber: generateFictionalId(),
    });
    setFormErrors({});
    setActiveTab('form');
  };

  const handleLoadRecordForEdit = (rec: DemoCardRecord) => {
    setEditingId(rec.id);
    setFormValues({
      fullNameEn: rec.fullNameEn,
      fullNameBn: rec.fullNameBn,
      fatherName: rec.fatherName,
      motherName: rec.motherName,
      dateOfBirth: rec.dateOfBirth,
      gender: rec.gender,
      bloodGroup: rec.bloodGroup,
      fictionalIdNumber: rec.fictionalIdNumber,
      presentAddress: rec.presentAddress,
      permanentAddress: rec.permanentAddress,
      occupation: rec.occupation,
      photoDataUrl: rec.photoDataUrl,
    });
    setFormErrors({});
    setActiveTab('form');
  };

  const handleLoadRecordForPreview = (rec: DemoCardRecord) => {
    setEditingId(rec.id);
    setFormValues({
      fullNameEn: rec.fullNameEn,
      fullNameBn: rec.fullNameBn,
      fatherName: rec.fatherName,
      motherName: rec.motherName,
      dateOfBirth: rec.dateOfBirth,
      gender: rec.gender,
      bloodGroup: rec.bloodGroup,
      fictionalIdNumber: rec.fictionalIdNumber,
      presentAddress: rec.presentAddress,
      permanentAddress: rec.permanentAddress,
      occupation: rec.occupation,
      photoDataUrl: rec.photoDataUrl,
    });
    setFormErrors({});
    setActiveTab('preview');
  };

  const handleAutoFillPreset = () => {
    const pick = FICTIONAL_PRESETS[Math.floor(Math.random() * FICTIONAL_PRESETS.length)];
    setFormValues((prev) => ({
      ...pick,
      fictionalIdNumber: generateFictionalId(),
      photoDataUrl: prev.photoDataUrl,
    }));
    setFormErrors({});
    showNotice('Loaded fictional sample data for demonstration.', 'info');
  };

  const handlePhotoSelect = async (file: File | null, saveImmediately = false) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      updateField('photoDataUrl', compressed);
      if (saveImmediately && editingId) {
        const updatedAt = new Date().toISOString();
        const next = records.map((rec) =>
          rec.id === editingId ? { ...rec, photoDataUrl: compressed, updatedAt } : rec
        );
        persistRecords(next);
      }
      showNotice('Profile photograph updated.', 'success');
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Unable to process the selected image.',
        'error'
      );
    }
  };

  const handleSaveCard = (event: React.FormEvent) => {
    event.preventDefault();
    const errors = validateDemoCardForm(formValues);
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      showNotice('Please fix the highlighted fields before generating the mockup.', 'error');
      return;
    }

    const now = new Date().toISOString();
    const cleanValues: DemoCardFormValues = {
      ...formValues,
      fullNameEn: formValues.fullNameEn.trim(),
      fullNameBn: formValues.fullNameBn.trim(),
      fatherName: formValues.fatherName.trim(),
      motherName: formValues.motherName.trim(),
      fictionalIdNumber: formValues.fictionalIdNumber.trim().toUpperCase(),
      presentAddress: formValues.presentAddress.trim(),
      permanentAddress: formValues.permanentAddress.trim(),
      occupation: formValues.occupation.trim(),
    };

    if (editingId) {
      const next = records.map((rec) =>
        rec.id === editingId ? { ...rec, ...cleanValues, updatedAt: now } : rec
      );
      persistRecords(next);
      setFormValues(cleanValues);
      showNotice('Demo card record updated locally.', 'success');
    } else {
      const newId = `demo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const newRecord: DemoCardRecord = {
        ...cleanValues,
        id: newId,
        createdAt: now,
        updatedAt: now,
      };
      persistRecords([newRecord, ...records]);
      setEditingId(newId);
      setFormValues(cleanValues);
      showNotice('New educational demo card saved locally.', 'success');
    }

    setActiveTab('preview');
  };

  const handleDeleteRecord = (id: string) => {
    const next = records.filter((rec) => rec.id !== id);
    persistRecords(next);
    setConfirmDeleteId(null);
    if (editingId === id) {
      setEditingId(null);
    }
    showNotice('Demo card deleted from local storage.', 'info');
  };

  const handleClearAll = () => {
    persistRecords([]);
    setEditingId(null);
    setConfirmClearAll(false);
    setFormValues({
      ...EMPTY_FORM_VALUES,
      fictionalIdNumber: generateFictionalId(),
    });
    showNotice('All demo records cleared from local storage.', 'info');
  };

  const handleRestoreSeeds = () => {
    const seeds = createSeedRecords();
    persistRecords(seeds);
    showNotice('Loaded fictional demo sample records.', 'success');
  };

  const handleDownloadPng = async (target: 'front' | 'back' | 'both') => {
    const el =
      target === 'front'
        ? frontCardRef.current
        : target === 'back'
        ? backCardRef.current
        : bothCardsRef.current;

    if (!el) {
      showNotice('Preview card is not ready yet. Open Preview first.', 'error');
      return;
    }

    setExporting(target);
    try {
      const canvas = await html2canvas(el, {
        scale: 2,
        backgroundColor: target === 'both' ? '#edf2f9' : '#ffffff',
        useCORS: true,
        logging: false,
      });
      const dataUrl = canvas.toDataURL('image/png');
      const safeId = (formValues.fictionalIdNumber || 'demo-card')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-');
      const link = document.createElement('a');
      link.download = `nid-studio-bd-sample-${safeId}-${target}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showNotice(`Downloaded ${target} SAMPLE mockup as PNG.`, 'success');
    } catch {
      showNotice('PNG export failed in this browser. Try Print Preview instead.', 'error');
    } finally {
      setExporting(null);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="ns-app">
      {/* Mandatory Safety Disclaimer Banner */}
      <div className="ns-safety-banner" role="note">
        <AlertTriangle size={16} />
        <span>
          <strong>SAMPLE – NOT A GOVERNMENT ID:</strong> NID Studio BD is strictly an educational
          UI demo using fictional data. No official logos, seals, signatures, QR codes, or
          barcodes are generated.
        </span>
      </div>

      <div className="ns-shell">
        {/* Responsive Sidebar / Navigation */}
        <aside className="ns-sidebar" aria-label="NID Studio BD Navigation">
          <div className="ns-brand">
            <div className="ns-brand-icon" aria-hidden="true">
              <CreditCard size={20} />
            </div>
            <div>
              <h2 className="ns-brand-title">NID Studio BD</h2>
              <p className="ns-brand-sub">Educational Demo</p>
            </div>
          </div>

          <nav className="ns-nav">
            <button
              type="button"
              className={`ns-nav-btn ${activeTab === 'dashboard' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('dashboard')}
            >
              <LayoutDashboard size={15} />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              className={`ns-nav-btn ${activeTab === 'form' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('form')}
            >
              <FilePlus2 size={15} />
              <span>{editingId ? 'Edit Card' : 'Create Card'}</span>
            </button>
            <button
              type="button"
              className={`ns-nav-btn ${activeTab === 'preview' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('preview')}
            >
              <Eye size={15} />
              <span>Preview &amp; Export</span>
            </button>
            <button
              type="button"
              className={`ns-nav-btn ${activeTab === 'records' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('records')}
            >
              <Database size={15} />
              <span>Records</span>
              <span className="ns-nav-badge">{records.length}</span>
            </button>
          </nav>

          <div className="ns-sidebar-note">
            <strong>Local Storage Mode:</strong> All fictional mockups stay exclusively inside
            your browser. No external servers, paid APIs, or real NID data are used.
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="ns-main">
          {notice && (
            <div
              className={`ns-toast ${
                notice.tone === 'success'
                  ? 'is-success'
                  : notice.tone === 'error'
                  ? 'is-error'
                  : ''
              }`}
              role="status"
            >
              {notice.tone === 'success' ? (
                <CheckCircle2 size={15} />
              ) : notice.tone === 'error' ? (
                <AlertTriangle size={15} />
              ) : (
                <Sparkles size={15} />
              )}
              <span style={{ flex: 1 }}>{notice.text}</span>
              <button
                type="button"
                className="ns-btn ns-btn-sm"
                onClick={() => setNotice(null)}
                aria-label="Dismiss message"
                style={{ padding: '2px 5px' }}
              >
                <X size={12} />
              </button>
            </div>
          )}

          {/* A. DASHBOARD */}
          {activeTab === 'dashboard' && (
            <section className="ns-panel">
              <div className="ns-panel-head">
                <div className="ns-panel-title-group">
                  <div className="ns-panel-icon">
                    <LayoutDashboard size={18} />
                  </div>
                  <div>
                    <h3 className="ns-panel-title">Dashboard</h3>
                    <p className="ns-panel-sub">
                      Overview of locally saved fictional demo card mockups.
                    </p>
                  </div>
                </div>
                <div className="ns-btn-row">
                  <button
                    type="button"
                    className="ns-btn ns-btn-primary"
                    onClick={handleStartNew}
                  >
                    <FilePlus2 size={14} />
                    <span>Create New Demo Card</span>
                  </button>
                </div>
              </div>

              <div className="ns-stats-grid">
                <div className="ns-stat-card">
                  <div className="ns-stat-icon">
                    <CreditCard size={18} />
                  </div>
                  <div>
                    <p className="ns-stat-label">Total Demo Cards</p>
                    <p className="ns-stat-value">{records.length}</p>
                  </div>
                </div>
                <div className="ns-stat-card">
                  <div className="ns-stat-icon">
                    <ImagePlus size={18} />
                  </div>
                  <div>
                    <p className="ns-stat-label">With Photos</p>
                    <p className="ns-stat-value">{withPhotoCount}</p>
                  </div>
                </div>
                <div className="ns-stat-card">
                  <div className="ns-stat-icon">
                    <FolderOpen size={18} />
                  </div>
                  <div>
                    <p className="ns-stat-label">Last Updated</p>
                    <p className="ns-stat-value" style={{ fontSize: '15px' }}>
                      {latestCreatedLabel}
                    </p>
                  </div>
                </div>
              </div>

              <div className="ns-panel-head" style={{ paddingTop: '4px' }}>
                <div className="ns-panel-title-group">
                  <h4 className="ns-panel-title" style={{ fontSize: '14px' }}>
                    Recent Demo Cards
                  </h4>
                </div>
                {records.length > 0 && (
                  <button
                    type="button"
                    className="ns-btn ns-btn-sm"
                    onClick={() => setActiveTab('records')}
                  >
                    View All ({records.length})
                  </button>
                )}
              </div>

              {recentRecords.length === 0 ? (
                <div className="ns-empty">
                  <div className="ns-empty-icon">
                    <CreditCard size={20} />
                  </div>
                  <p style={{ margin: 0, fontWeight: 700, color: '#0f172a' }}>
                    No demo cards saved yet
                  </p>
                  <p style={{ margin: 0 }}>
                    Create your first fictional identity-card mockup or load sample records.
                  </p>
                  <div className="ns-btn-row" style={{ marginTop: '6px' }}>
                    <button
                      type="button"
                      className="ns-btn ns-btn-primary ns-btn-sm"
                      onClick={handleStartNew}
                    >
                      <FilePlus2 size={13} />
                      <span>Create New Demo Card</span>
                    </button>
                    <button
                      type="button"
                      className="ns-btn ns-btn-sm"
                      onClick={handleRestoreSeeds}
                    >
                      <Sparkles size={13} />
                      <span>Load Fictional Samples</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="ns-record-grid">
                  {recentRecords.map((rec) => (
                    <article key={rec.id} className="ns-record-card">
                      <div className="ns-record-top">
                        {rec.photoDataUrl ? (
                          <img
                            src={rec.photoDataUrl}
                            alt={rec.fullNameEn}
                            className="ns-record-avatar"
                          />
                        ) : (
                          <div className="ns-record-avatar-fallback" aria-hidden="true">
                            <UserRound size={20} />
                          </div>
                        )}
                        <div className="ns-record-meta">
                          <h5 className="ns-record-name">{rec.fullNameEn}</h5>
                          <p className="ns-record-bn">{rec.fullNameBn}</p>
                          <span className="ns-record-id">{rec.fictionalIdNumber}</span>
                        </div>
                      </div>
                      <div className="ns-record-info-row">
                        <span>{rec.occupation}</span>
                        <div className="ns-btn-row">
                          <button
                            type="button"
                            className="ns-btn ns-btn-sm"
                            onClick={() => handleLoadRecordForPreview(rec)}
                          >
                            <Eye size={12} />
                            <span>Preview</span>
                          </button>
                          <button
                            type="button"
                            className="ns-btn ns-btn-sm"
                            onClick={() => handleLoadRecordForEdit(rec)}
                          >
                            <Pencil size={12} />
                            <span>Edit</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* B. INFORMATION FORM */}
          {activeTab === 'form' && (
            <section className="ns-panel">
              <div className="ns-panel-head">
                <div className="ns-panel-title-group">
                  <div className="ns-panel-icon">
                    <FilePlus2 size={18} />
                  </div>
                  <div>
                    <h3 className="ns-panel-title">
                      {editingId ? 'Edit Fictional Demo Card' : 'Create Fictional Demo Card'}
                    </h3>
                    <p className="ns-panel-sub">
                      Enter synthetic details only. All cards display a permanent SAMPLE
                      watermark.
                    </p>
                  </div>
                </div>
                <div className="ns-btn-row">
                  <button
                    type="button"
                    className="ns-btn ns-btn-sm"
                    onClick={handleAutoFillPreset}
                  >
                    <Sparkles size={13} />
                    <span>Auto-Fill Fictional Data</span>
                  </button>
                  {editingId && (
                    <button
                      type="button"
                      className="ns-btn ns-btn-sm"
                      onClick={handleStartNew}
                    >
                      <RefreshCw size={13} />
                      <span>New Blank</span>
                    </button>
                  )}
                </div>
              </div>

              <form onSubmit={handleSaveCard} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Photo Upload */}
                <div className="ns-photo-box">
                  {formValues.photoDataUrl ? (
                    <img
                      src={formValues.photoDataUrl}
                      alt="Profile preview"
                      className="ns-photo-preview"
                    />
                  ) : (
                    <div className="ns-photo-placeholder">
                      <UserRound size={24} />
                      <span>No Photo</span>
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: '180px' }}>
                    <p style={{ margin: 0, fontSize: '12.5px', fontWeight: 800, color: '#1e3a8a' }}>
                      Profile Photograph (Optional)
                    </p>
                    <p style={{ margin: '2px 0 8px', fontSize: '11px', color: '#475569' }}>
                      JPG, PNG, or WebP. Automatically resized locally for fast storage.
                    </p>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        void handlePhotoSelect(file);
                        e.target.value = '';
                      }}
                    />
                    <div className="ns-btn-row">
                      <button
                        type="button"
                        className="ns-btn ns-btn-primary ns-btn-sm"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={12} />
                        <span>{formValues.photoDataUrl ? 'Change Photo' : 'Upload Photo'}</span>
                      </button>
                      {formValues.photoDataUrl && (
                        <button
                          type="button"
                          className="ns-btn ns-btn-danger ns-btn-sm"
                          onClick={() => updateField('photoDataUrl', '')}
                        >
                          <Trash2 size={12} />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="ns-form-grid">
                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-name-en">
                      <span>Full Name (English) *</span>
                    </label>
                    <input
                      id="ns-name-en"
                      type="text"
                      className={`ns-input ${formErrors.fullNameEn ? 'is-error' : ''}`}
                      placeholder="e.g., Farhana Yasmin Demo"
                      value={formValues.fullNameEn}
                      onChange={(e) => updateField('fullNameEn', e.target.value)}
                    />
                    {formErrors.fullNameEn && (
                      <p className="ns-field-error">{formErrors.fullNameEn}</p>
                    )}
                  </div>

                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-name-bn">
                      <span>Full Name (Bangla) *</span>
                    </label>
                    <input
                      id="ns-name-bn"
                      type="text"
                      className={`ns-input ${formErrors.fullNameBn ? 'is-error' : ''}`}
                      placeholder="যেমন: ফারহানা ইয়াসমিন (নমুনা)"
                      value={formValues.fullNameBn}
                      onChange={(e) => updateField('fullNameBn', e.target.value)}
                    />
                    {formErrors.fullNameBn && (
                      <p className="ns-field-error">{formErrors.fullNameBn}</p>
                    )}
                  </div>

                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-father">
                      <span>Father&apos;s Name *</span>
                    </label>
                    <input
                      id="ns-father"
                      type="text"
                      className={`ns-input ${formErrors.fatherName ? 'is-error' : ''}`}
                      placeholder="e.g., Rafiqul Islam Demo"
                      value={formValues.fatherName}
                      onChange={(e) => updateField('fatherName', e.target.value)}
                    />
                    {formErrors.fatherName && (
                      <p className="ns-field-error">{formErrors.fatherName}</p>
                    )}
                  </div>

                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-mother">
                      <span>Mother&apos;s Name *</span>
                    </label>
                    <input
                      id="ns-mother"
                      type="text"
                      className={`ns-input ${formErrors.motherName ? 'is-error' : ''}`}
                      placeholder="e.g., Nasima Akter Demo"
                      value={formValues.motherName}
                      onChange={(e) => updateField('motherName', e.target.value)}
                    />
                    {formErrors.motherName && (
                      <p className="ns-field-error">{formErrors.motherName}</p>
                    )}
                  </div>

                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-dob">
                      <span>Date of Birth *</span>
                    </label>
                    <input
                      id="ns-dob"
                      type="date"
                      className={`ns-input ${formErrors.dateOfBirth ? 'is-error' : ''}`}
                      value={formValues.dateOfBirth}
                      onChange={(e) => updateField('dateOfBirth', e.target.value)}
                    />
                    {formErrors.dateOfBirth && (
                      <p className="ns-field-error">{formErrors.dateOfBirth}</p>
                    )}
                  </div>

                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-gender">
                      <span>Gender *</span>
                    </label>
                    <select
                      id="ns-gender"
                      className="ns-select"
                      value={formValues.gender}
                      onChange={(e) => updateField('gender', e.target.value as GenderOption)}
                    >
                      {GENDER_OPTIONS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-blood">
                      <span>Blood Group *</span>
                    </label>
                    <select
                      id="ns-blood"
                      className="ns-select"
                      value={formValues.bloodGroup}
                      onChange={(e) =>
                        updateField('bloodGroup', e.target.value as BloodGroupOption)
                      }
                    >
                      {BLOOD_GROUP_OPTIONS.map((bg) => (
                        <option key={bg} value={bg}>
                          {bg}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ns-field">
                    <label className="ns-label" htmlFor="ns-fictional-id">
                      <span>Fictional ID Number *</span>
                      <button
                        type="button"
                        className="ns-btn ns-btn-sm"
                        style={{ padding: '2px 7px', fontSize: '10px' }}
                        onClick={() => updateField('fictionalIdNumber', generateFictionalId())}
                      >
                        <RefreshCw size={10} />
                        <span>Generate</span>
                      </button>
                    </label>
                    <input
                      id="ns-fictional-id"
                      type="text"
                      className={`ns-input ${formErrors.fictionalIdNumber ? 'is-error' : ''}`}
                      placeholder="DEMO-0000-1234"
                      value={formValues.fictionalIdNumber}
                      onChange={(e) =>
                        updateField('fictionalIdNumber', e.target.value.toUpperCase())
                      }
                    />
                    {formErrors.fictionalIdNumber && (
                      <p className="ns-field-error">{formErrors.fictionalIdNumber}</p>
                    )}
                  </div>

                  <div className="ns-field ns-field-full">
                    <label className="ns-label" htmlFor="ns-occupation">
                      <span>Occupation *</span>
                    </label>
                    <input
                      id="ns-occupation"
                      type="text"
                      className={`ns-input ${formErrors.occupation ? 'is-error' : ''}`}
                      placeholder="e.g., Software UI Learner"
                      value={formValues.occupation}
                      onChange={(e) => updateField('occupation', e.target.value)}
                    />
                    {formErrors.occupation && (
                      <p className="ns-field-error">{formErrors.occupation}</p>
                    )}
                  </div>

                  <div className="ns-field ns-field-full">
                    <label className="ns-label" htmlFor="ns-present">
                      <span>Present Address (Fictional) *</span>
                    </label>
                    <textarea
                      id="ns-present"
                      className={`ns-textarea ${formErrors.presentAddress ? 'is-error' : ''}`}
                      placeholder="e.g., House 00 (Fictional), Demo Road 7, Sample Sector, Dhaka-0000"
                      value={formValues.presentAddress}
                      onChange={(e) => updateField('presentAddress', e.target.value)}
                    />
                    {formErrors.presentAddress && (
                      <p className="ns-field-error">{formErrors.presentAddress}</p>
                    )}
                  </div>

                  <div className="ns-field ns-field-full">
                    <label className="ns-label" htmlFor="ns-permanent">
                      <span>Permanent Address (Fictional) *</span>
                    </label>
                    <textarea
                      id="ns-permanent"
                      className={`ns-textarea ${formErrors.permanentAddress ? 'is-error' : ''}`}
                      placeholder="e.g., Village: Testpur, Post: Mockgram-0000, Example District"
                      value={formValues.permanentAddress}
                      onChange={(e) => updateField('permanentAddress', e.target.value)}
                    />
                    {formErrors.permanentAddress && (
                      <p className="ns-field-error">{formErrors.permanentAddress}</p>
                    )}
                  </div>
                </div>

                <div className="ns-btn-row" style={{ justifyContent: 'space-between' }}>
                  <button
                    type="button"
                    className="ns-btn"
                    onClick={() => setActiveTab('preview')}
                  >
                    <Eye size={14} />
                    <span>Live Preview</span>
                  </button>
                  <button type="submit" className="ns-btn ns-btn-primary">
                    <CheckCircle2 size={14} />
                    <span>{editingId ? 'Save & Preview Mockup' : 'Generate & Save Demo Card'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* C & D. LIVE PREVIEW & EXPORT */}
          {activeTab === 'preview' && (
            <section className="ns-panel">
              <div className="ns-panel-head">
                <div className="ns-panel-title-group">
                  <div className="ns-panel-icon">
                    <Eye size={18} />
                  </div>
                  <div>
                    <h3 className="ns-panel-title">Live Preview &amp; Export</h3>
                    <p className="ns-panel-sub">
                      Front and back fictional mockups marked SAMPLE – NOT A GOVERNMENT ID.
                    </p>
                  </div>
                </div>

                <div className="ns-btn-row">
                  <input
                    ref={quickPhotoInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      void handlePhotoSelect(file, true);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    className="ns-btn ns-btn-sm"
                    onClick={() => setActiveTab('form')}
                  >
                    <Pencil size={13} />
                    <span>Edit Info</span>
                  </button>
                  <button
                    type="button"
                    className="ns-btn ns-btn-sm"
                    onClick={() => quickPhotoInputRef.current?.click()}
                  >
                    <ImagePlus size={13} />
                    <span>Change Photo</span>
                  </button>
                  <button
                    type="button"
                    className="ns-btn ns-btn-sm"
                    onClick={handlePrint}
                  >
                    <Printer size={13} />
                    <span>Print Preview</span>
                  </button>
                </div>
              </div>

              {/* Export actions */}
              <div className="ns-btn-row">
                <button
                  type="button"
                  className="ns-btn ns-btn-primary ns-btn-sm"
                  disabled={exporting !== null}
                  onClick={() => void handleDownloadPng('front')}
                >
                  <Download size={13} />
                  <span>{exporting === 'front' ? 'Exporting...' : 'Download Front PNG'}</span>
                </button>
                <button
                  type="button"
                  className="ns-btn ns-btn-primary ns-btn-sm"
                  disabled={exporting !== null}
                  onClick={() => void handleDownloadPng('back')}
                >
                  <Download size={13} />
                  <span>{exporting === 'back' ? 'Exporting...' : 'Download Back PNG'}</span>
                </button>
                <button
                  type="button"
                  className="ns-btn ns-btn-sm"
                  disabled={exporting !== null}
                  onClick={() => void handleDownloadPng('both')}
                >
                  <Download size={13} />
                  <span>{exporting === 'both' ? 'Exporting...' : 'Download Both PNG'}</span>
                </button>
              </div>

              <div id="ns-print-area" ref={bothCardsRef} className="ns-card-export-stage">
                <div className="ns-preview-layout" style={{ width: '100%' }}>
                  <div className="ns-card-scaler" style={{ flexDirection: 'column', alignItems: 'center' }}>
                    <div className="ns-card-side-label">Front Side · Educational Mockup</div>
                    <NidCardMockup data={formValues} side="front" cardRef={frontCardRef} />
                  </div>
                  <div className="ns-card-scaler" style={{ flexDirection: 'column', alignItems: 'center' }}>
                    <div className="ns-card-side-label">Back Side · Educational Mockup</div>
                    <NidCardMockup data={formValues} side="back" cardRef={backCardRef} />
                  </div>
                </div>
              </div>

              <div className="ns-safety-banner" style={{ justifyContent: 'space-between' }}>
                <span>
                  Current Mockup ID:{' '}
                  <strong style={{ fontFamily: 'JetBrains Mono, monospace' }}>
                    {formValues.fictionalIdNumber || 'DEMO-0000-0000'}
                  </strong>
                </span>
                <span>DOB: {formatDisplayDate(formValues.dateOfBirth)}</span>
              </div>
            </section>
          )}

          {/* E. DATA MANAGEMENT / RECORDS */}
          {activeTab === 'records' && (
            <section className="ns-panel">
              <div className="ns-panel-head">
                <div className="ns-panel-title-group">
                  <div className="ns-panel-icon">
                    <Database size={18} />
                  </div>
                  <div>
                    <h3 className="ns-panel-title">Saved Demo Records</h3>
                    <p className="ns-panel-sub">
                      Search, preview, edit, or delete fictional records stored locally.
                    </p>
                  </div>
                </div>

                <div className="ns-btn-row">
                  <button
                    type="button"
                    className="ns-btn ns-btn-primary ns-btn-sm"
                    onClick={handleStartNew}
                  >
                    <FilePlus2 size={13} />
                    <span>New Card</span>
                  </button>
                  {records.length > 0 && (
                    <button
                      type="button"
                      className="ns-btn ns-btn-danger ns-btn-sm"
                      onClick={() => setConfirmClearAll(true)}
                    >
                      <Trash2 size={13} />
                      <span>Clear All Data</span>
                    </button>
                  )}
                </div>
              </div>

              {confirmClearAll && (
                <div className="ns-confirm-bar" role="alert">
                  <span>Delete all {records.length} locally saved demo records?</span>
                  <div className="ns-btn-row">
                    <button
                      type="button"
                      className="ns-btn ns-btn-sm"
                      onClick={() => setConfirmClearAll(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="ns-btn ns-btn-danger ns-btn-sm"
                      onClick={handleClearAll}
                    >
                      Yes, Clear All
                    </button>
                  </div>
                </div>
              )}

              <div className="ns-btn-row">
                <div className="ns-search-wrap">
                  <Search size={15} className="ns-search-icon" />
                  <input
                    type="text"
                    className="ns-input ns-search-input"
                    placeholder="Search by name, fictional ID, occupation, or address..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                {searchQuery && (
                  <button
                    type="button"
                    className="ns-btn ns-btn-sm"
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={13} />
                    <span>Clear Search</span>
                  </button>
                )}
              </div>

              {filteredRecords.length === 0 ? (
                <div className="ns-empty">
                  <div className="ns-empty-icon">
                    <Search size={18} />
                  </div>
                  <p style={{ margin: 0, fontWeight: 700, color: '#0f172a' }}>
                    {searchQuery ? 'No matching demo records found' : 'No demo records yet'}
                  </p>
                  <p style={{ margin: 0 }}>
                    {searchQuery
                      ? 'Try a different keyword or clear the search box.'
                      : 'Create a fictional mockup card or restore the sample records.'}
                  </p>
                  {!searchQuery && (
                    <button
                      type="button"
                      className="ns-btn ns-btn-sm"
                      onClick={handleRestoreSeeds}
                    >
                      <Sparkles size={13} />
                      <span>Load Fictional Samples</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="ns-record-grid">
                  {filteredRecords.map((rec) => (
                    <article key={rec.id} className="ns-record-card">
                      <div className="ns-record-top">
                        {rec.photoDataUrl ? (
                          <img
                            src={rec.photoDataUrl}
                            alt={rec.fullNameEn}
                            className="ns-record-avatar"
                          />
                        ) : (
                          <div className="ns-record-avatar-fallback" aria-hidden="true">
                            <UserRound size={20} />
                          </div>
                        )}
                        <div className="ns-record-meta">
                          <h5 className="ns-record-name">{rec.fullNameEn}</h5>
                          <p className="ns-record-bn">{rec.fullNameBn}</p>
                          <span className="ns-record-id">{rec.fictionalIdNumber}</span>
                        </div>
                      </div>

                      <div style={{ fontSize: '11px', color: '#475569', lineHeight: 1.4 }}>
                        <div>
                          <strong>Occupation:</strong> {rec.occupation} ·{' '}
                          <strong>Blood:</strong> {rec.bloodGroup}
                        </div>
                        <div>
                          <strong>Updated:</strong> {formatTimestamp(rec.updatedAt)}
                        </div>
                      </div>

                      {confirmDeleteId === rec.id ? (
                        <div className="ns-confirm-bar" style={{ padding: '7px 10px' }}>
                          <span style={{ fontSize: '11px' }}>Delete this record?</span>
                          <div className="ns-btn-row">
                            <button
                              type="button"
                              className="ns-btn ns-btn-sm"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              No
                            </button>
                            <button
                              type="button"
                              className="ns-btn ns-btn-danger ns-btn-sm"
                              onClick={() => handleDeleteRecord(rec.id)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="ns-record-info-row">
                          <div className="ns-btn-row">
                            <button
                              type="button"
                              className="ns-btn ns-btn-sm"
                              onClick={() => handleLoadRecordForPreview(rec)}
                            >
                              <Eye size={12} />
                              <span>Preview</span>
                            </button>
                            <button
                              type="button"
                              className="ns-btn ns-btn-sm"
                              onClick={() => handleLoadRecordForEdit(rec)}
                            >
                              <Pencil size={12} />
                              <span>Edit</span>
                            </button>
                          </div>
                          <button
                            type="button"
                            className="ns-btn ns-btn-danger ns-btn-sm"
                            onClick={() => setConfirmDeleteId(rec.id)}
                            aria-label={`Delete ${rec.fullNameEn}`}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </main>
      </div>
    </div>
  );
};

export default NidStudioApp;
