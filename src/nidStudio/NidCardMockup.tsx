import React from 'react';
import { UserRound } from 'lucide-react';
import { type DemoCardFormValues, formatDisplayDate } from './types.ts';

interface CardFaceProps {
  data: DemoCardFormValues;
  side: 'front' | 'back';
  cardRef?: React.RefObject<HTMLDivElement | null>;
}

const WATERMARK_ROWS = [
  'SAMPLE • NOT A GOVERNMENT ID • SAMPLE',
  'EDUCATIONAL DEMO • SAMPLE • NOT VALID',
  'SAMPLE • NOT A GOVERNMENT ID • SAMPLE',
  'EDUCATIONAL DEMO • SAMPLE • NOT VALID',
];

function WatermarkOverlay() {
  return (
    <div className="ns-card-watermark" aria-hidden="true">
      {WATERMARK_ROWS.map((text, idx) => (
        <div key={idx} className="ns-card-watermark-row">
          {text}
        </div>
      ))}
    </div>
  );
}

export const NidCardMockup: React.FC<CardFaceProps> = ({ data, side, cardRef }) => {
  const displayNameEn = data.fullNameEn.trim() || 'Fictional Full Name';
  const displayNameBn = data.fullNameBn.trim() || 'কাল্পনিক পূর্ণ নাম (নমুনা)';
  const displayFather = data.fatherName.trim() || 'Fictional Father Name';
  const displayMother = data.motherName.trim() || 'Fictional Mother Name';
  const displayId = data.fictionalIdNumber.trim().toUpperCase() || 'DEMO-0000-0000';
  const displayDob = data.dateOfBirth ? formatDisplayDate(data.dateOfBirth) : 'DD MMM YYYY';
  const displayPresent =
    data.presentAddress.trim() || 'House 00 (Fictional), Demo Road, Sample City-0000';
  const displayPermanent =
    data.permanentAddress.trim() || 'Village: Testpur, Post: Mockgram-0000, Example District';
  const displayOccupation = data.occupation.trim() || 'Educational Demo User';

  if (side === 'front') {
    return (
      <div
        ref={cardRef}
        className="ns-id-card"
        role="img"
        aria-label={`Fictional educational ID card front mockup for ${displayNameEn}. Sample, not a government ID.`}
      >
        <WatermarkOverlay />

        <div className="ns-card-disclaimer-top">
          SAMPLE – NOT A GOVERNMENT ID
        </div>

        <div className="ns-card-header">
          <div className="ns-card-brand">
            <div className="ns-card-emblem" aria-hidden="true">
              EDU
            </div>
            <div>
              <p className="ns-card-org-title">NID Studio BD</p>
              <p className="ns-card-org-sub">Fictional Identity Card Mockup</p>
            </div>
          </div>
          <span className="ns-card-demo-tag">Front · Demo</span>
        </div>

        <div className="ns-card-body">
          <div className="ns-card-photo-col">
            {data.photoDataUrl ? (
              <img
                src={data.photoDataUrl}
                alt="Uploaded fictional profile"
                className="ns-card-photo"
              />
            ) : (
              <div className="ns-card-photo-empty">
                <UserRound size={28} strokeWidth={1.8} />
                <span>No Photo</span>
              </div>
            )}
            <span className="ns-card-blood-pill">{data.bloodGroup || 'N/A'}</span>
          </div>

          <div className="ns-card-fields">
            <p className="ns-card-name-bn">{displayNameBn}</p>
            <p className="ns-card-name-en">{displayNameEn}</p>

            <div className="ns-card-kv">
              <span className="ns-card-kv-label">Father:</span>
              <span className="ns-card-kv-val">{displayFather}</span>
            </div>
            <div className="ns-card-kv">
              <span className="ns-card-kv-label">Mother:</span>
              <span className="ns-card-kv-val">{displayMother}</span>
            </div>
            <div className="ns-card-kv">
              <span className="ns-card-kv-label">DOB:</span>
              <span className="ns-card-kv-val">{displayDob}</span>
            </div>
            <div className="ns-card-kv">
              <span className="ns-card-kv-label">Gender:</span>
              <span className="ns-card-kv-val">{data.gender || '—'}</span>
            </div>

            <div className="ns-card-id-box">
              <span className="ns-card-id-label">Demo ID:</span>
              <span className="ns-card-id-val">{displayId}</span>
            </div>
          </div>
        </div>

        <div className="ns-card-footer">
          <span>Educational UI Mockup</span>
          <span className="ns-card-footer-warn">Not Official · Synthetic Data</span>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      className="ns-id-card ns-id-card-back"
      role="img"
      aria-label={`Fictional educational ID card back mockup for ${displayNameEn}. Sample, not a government ID.`}
    >
      <WatermarkOverlay />

      <div className="ns-card-disclaimer-top">
        SAMPLE – NOT A GOVERNMENT ID
      </div>

      <div className="ns-card-header">
        <div className="ns-card-brand">
          <div className="ns-card-emblem" aria-hidden="true">
            BD
          </div>
          <div>
            <p className="ns-card-org-title">NID Studio BD · Reverse</p>
            <p className="ns-card-org-sub">Synthetic Learning Card Template</p>
          </div>
        </div>
        <span className="ns-card-demo-tag">Back · Demo</span>
      </div>

      <div className="ns-card-back-body">
        <div className="ns-card-back-notice">
          এই কার্ডটি শুধুমাত্র শিক্ষাগত ও ইউআই ডেমো উদ্দেশ্যে তৈরি। এটি কোনো সরকারি পরিচয়পত্র নয়।
          <br />
          Created strictly for educational &amp; UI demonstration purposes.
        </div>

        <div className="ns-card-addr-block">
          <p className="ns-card-addr-title">Present Address (Fictional)</p>
          <p className="ns-card-addr-text">{displayPresent}</p>
        </div>

        <div className="ns-card-addr-block">
          <p className="ns-card-addr-title">Permanent Address (Fictional)</p>
          <p className="ns-card-addr-text">{displayPermanent}</p>
        </div>

        <div className="ns-card-back-meta-grid">
          <div className="ns-card-meta-chip">
            <span className="ns-card-meta-chip-label">Occupation</span>
            <span className="ns-card-meta-chip-val">{displayOccupation}</span>
          </div>
          <div className="ns-card-meta-chip">
            <span className="ns-card-meta-chip-label">Blood Group</span>
            <span className="ns-card-meta-chip-val">{data.bloodGroup || '—'}</span>
          </div>
          <div className="ns-card-meta-chip">
            <span className="ns-card-meta-chip-label">Reference</span>
            <span className="ns-card-meta-chip-val">{displayId}</span>
          </div>
        </div>

        <div className="ns-card-no-barcode-box">
          No Official Seal · No Signature · No Barcode / QR Code
        </div>
      </div>

      <div className="ns-card-footer">
        <span>Local Browser Demo Only</span>
        <span className="ns-card-footer-warn">Sample – Not Valid</span>
      </div>
    </div>
  );
};
