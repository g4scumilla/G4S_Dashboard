export type GenderOption = 'Female' | 'Male' | 'Other';
export type BloodGroupOption =
  | 'A+'
  | 'A-'
  | 'B+'
  | 'B-'
  | 'AB+'
  | 'AB-'
  | 'O+'
  | 'O-'
  | 'Not Specified';

export interface DemoCardRecord {
  id: string;
  fullNameEn: string;
  fullNameBn: string;
  fatherName: string;
  motherName: string;
  dateOfBirth: string;
  gender: GenderOption;
  bloodGroup: BloodGroupOption;
  fictionalIdNumber: string;
  presentAddress: string;
  permanentAddress: string;
  occupation: string;
  photoDataUrl: string;
  createdAt: string;
  updatedAt: string;
}

export type DemoCardFormValues = Omit<DemoCardRecord, 'id' | 'createdAt' | 'updatedAt'>;
export type DemoCardFormErrors = Partial<Record<keyof DemoCardFormValues, string>>;

export const NID_STUDIO_STORAGE_KEY = 'nid_studio_bd_records_v1';

export const GENDER_OPTIONS: GenderOption[] = ['Female', 'Male', 'Other'];

export const BLOOD_GROUP_OPTIONS: BloodGroupOption[] = [
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-',
  'Not Specified',
];

export const EMPTY_FORM_VALUES: DemoCardFormValues = {
  fullNameEn: '',
  fullNameBn: '',
  fatherName: '',
  motherName: '',
  dateOfBirth: '',
  gender: 'Female',
  bloodGroup: 'O+',
  fictionalIdNumber: '',
  presentAddress: '',
  permanentAddress: '',
  occupation: '',
  photoDataUrl: '',
};

export const FICTIONAL_PRESETS: DemoCardFormValues[] = [
  {
    fullNameEn: 'Farhana Yasmin Demo',
    fullNameBn: 'ফারহানা ইয়াসমিন (নমুনা)',
    fatherName: 'Rafiqul Islam Demo',
    motherName: 'Nasima Akter Demo',
    dateOfBirth: '1999-05-14',
    gender: 'Female',
    bloodGroup: 'O+',
    fictionalIdNumber: 'DEMO-0000-1024',
    presentAddress: 'House 00 (Fictional), Demo Road 7, Sample Sector, Dhaka-0000',
    permanentAddress: 'Village: Testpur, Post: Mockgram-0000, Example District',
    occupation: 'Software UI Learner',
    photoDataUrl: '',
  },
  {
    fullNameEn: 'Tanvir Ahmed Sample',
    fullNameBn: 'তানভীর আহমেদ (নমুনা)',
    fatherName: 'Kamrul Hasan Sample',
    motherName: 'Salma Begum Sample',
    dateOfBirth: '1996-11-22',
    gender: 'Male',
    bloodGroup: 'B+',
    fictionalIdNumber: 'SAMPLE-0000-2048',
    presentAddress: 'Flat 0B, Placeholder Avenue, Demo City-0000',
    permanentAddress: 'Road 00, Fictional Para, Prototype Upazila, Sample Zila',
    occupation: 'Frontend Student',
    photoDataUrl: '',
  },
  {
    fullNameEn: 'Nadia Chowdhury Test',
    fullNameBn: 'নাদিয়া চৌধুরী (নমুনা)',
    fatherName: 'Mahmudul Haque Test',
    motherName: 'Roksana Parvin Test',
    dateOfBirth: '2001-02-09',
    gender: 'Female',
    bloodGroup: 'A+',
    fictionalIdNumber: 'MOCK-0000-3072',
    presentAddress: 'Plot 00, Sandbox Lane, Education Hub, Demo Town-0000',
    permanentAddress: 'Demo Bari, Sample Union, Fictional District-0000',
    occupation: 'Product Design Trainee',
    photoDataUrl: '',
  },
];

export function createSeedRecords(): DemoCardRecord[] {
  const now = Date.now();
  return FICTIONAL_PRESETS.slice(0, 2).map((preset, idx) => {
    const ts = new Date(now - (idx + 1) * 3600 * 1000 * 24).toISOString();
    return {
      ...preset,
      id: `demo-seed-${idx + 1}`,
      createdAt: ts,
      updatedAt: ts,
    };
  });
}

export function generateFictionalId(): string {
  const prefixes = ['DEMO', 'SAMPLE', 'MOCK', 'TEST'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const suffix = String(1000 + Math.floor(Math.random() * 8999));
  return `${prefix}-0000-${suffix}`;
}

/**
 * Ensures every ID number is clearly fictional/invalid so mockups cannot
 * be mistaken for a real government-issued identification number.
 */
export function isValidFictionalId(raw: string): boolean {
  const value = raw.trim().toUpperCase();
  if (value.length < 6 || value.length > 24) return false;
  if (/^\d{10}$|^\d{13}$|^\d{17}$/.test(value)) return false;
  return /^(DEMO|SAMPLE|MOCK|TEST)-[A-Z0-9-]{3,18}$/.test(value);
}

export function validateDemoCardForm(values: DemoCardFormValues): DemoCardFormErrors {
  const errors: DemoCardFormErrors = {};

  if (!values.fullNameEn.trim() || values.fullNameEn.trim().length < 2) {
    errors.fullNameEn = 'Enter a fictional full name in English (at least 2 characters).';
  }
  if (!values.fullNameBn.trim() || values.fullNameBn.trim().length < 2) {
    errors.fullNameBn = 'Enter a fictional full name in Bangla (at least 2 characters).';
  }
  if (!values.fatherName.trim()) {
    errors.fatherName = "Enter a fictional father's name.";
  }
  if (!values.motherName.trim()) {
    errors.motherName = "Enter a fictional mother's name.";
  }
  if (!values.dateOfBirth.trim()) {
    errors.dateOfBirth = 'Select a date of birth.';
  } else {
    const dob = new Date(values.dateOfBirth);
    if (Number.isNaN(dob.getTime())) {
      errors.dateOfBirth = 'Enter a valid date.';
    } else if (dob > new Date()) {
      errors.dateOfBirth = 'Date of birth cannot be in the future.';
    } else if (dob.getFullYear() < 1900) {
      errors.dateOfBirth = 'Enter a year after 1900.';
    }
  }
  if (!values.fictionalIdNumber.trim()) {
    errors.fictionalIdNumber = 'Enter a fictional ID (e.g., DEMO-0000-1234).';
  } else if (!isValidFictionalId(values.fictionalIdNumber)) {
    errors.fictionalIdNumber =
      'Use a clearly fictional prefix: DEMO-, SAMPLE-, MOCK-, or TEST- (numeric 10/13/17-digit IDs are blocked).';
  }
  if (!values.presentAddress.trim() || values.presentAddress.trim().length < 5) {
    errors.presentAddress = 'Enter a fictional present address.';
  }
  if (!values.permanentAddress.trim() || values.permanentAddress.trim().length < 5) {
    errors.permanentAddress = 'Enter a fictional permanent address.';
  }
  if (!values.occupation.trim()) {
    errors.occupation = 'Enter an occupation or role.';
  }

  return errors;
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTimestamp(iso: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function loadStoredRecords(): DemoCardRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(NID_STUDIO_STORAGE_KEY);
    if (!raw) {
      const seeds = createSeedRecords();
      window.localStorage.setItem(NID_STUDIO_STORAGE_KEY, JSON.stringify(seeds));
      return seeds;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DemoCardRecord =>
        Boolean(item && typeof item.id === 'string' && typeof item.fullNameEn === 'string')
    );
  } catch {
    return [];
  }
}

export function saveStoredRecords(records: DemoCardRecord[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(NID_STUDIO_STORAGE_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

/**
 * Downscales uploaded photos via HTMLCanvasElement so records fit safely
 * inside browser localStorage without exceeding quota.
 */
export function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please upload a valid image file (PNG, JPG, or WebP).'));
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      reject(new Error('Image is too large. Please choose a photo under 6 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the selected image.'));
      img.onload = () => {
        const maxDim = 360;
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
