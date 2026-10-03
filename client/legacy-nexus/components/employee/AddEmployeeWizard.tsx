import React, { useState } from 'react';
import { Employee, Gender, BloodGroup, EmploymentStatus, EmploymentType } from '../../types/hrms';
import { DEPARTMENTS, LOCATIONS, SHIFTS } from '../../data/mockData';
import { hrmsService } from '../../services/hrmsService';
import {
  X,
  Check,
  ChevronRight,
  ChevronLeft,
  User,
  Phone,
  Briefcase,
  Building,
  HeartPulse,
  FileText,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';

interface AddEmployeeWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newEmployee: Employee) => void;
}

export const AddEmployeeWizard: React.FC<AddEmployeeWizardProps> = ({ isOpen, onClose, onSuccess }) => {
  const [currentStep, setCurrentStep] = useState(1);
  const [submitted, setSubmitted] = useState(false);
  const [createdEmp, setCreatedEmp] = useState<Employee | null>(null);

  // Form State
  const [formData, setFormData] = useState({
    // Step 1: Basic Information
    employeeId: `ACME-${Math.floor(1033 + Math.random() * 900)}`,
    firstName: '',
    middleName: '',
    lastName: '',
    preferredName: '',
    gender: 'female' as Gender,
    dateOfBirth: '1995-06-15',
    maritalStatus: 'single' as 'single' | 'married',
    bloodGroup: 'B+' as BloodGroup,
    nationality: 'Indian',

    // Step 2: Contact Information
    personalEmail: '',
    officialEmail: '',
    mobile: '+91 ',
    currentAddress: '',
    permanentAddress: '',
    city: '',
    state: '',
    pincode: '560103',
    country: 'India',

    // Step 3: Employment Information
    dateOfJoining: '2026-10-01',
    confirmationDate: '',
    employmentStatus: 'probation' as EmploymentStatus,
    employmentType: 'full_time' as EmploymentType,
    jobLevel: 'L4 - Senior',
    probationMonths: 6,
    noticePeriodDays: 60,

    // Step 4: Organization Information
    departmentId: '',
    departmentName: '',
    designationId: '',
    designationTitle: '',
    reportingManagerName: '',
    businessUnit: '',
    locationId: '',
    locationName: '',
    costCenter: '',
    shiftId: '',
    shiftName: 'General Shift',
    weeklyOff: ['Saturday', 'Sunday'],

    // Step 5: Emergency Contact
    emergencyName: '',
    emergencyRelationship: 'Parent',
    emergencyMobile: '+91 ',

    // Step 6: Documents
    docIdProof: 'Aadhaar_Card_Scanned.pdf',
    docEducation: 'Degree_Certificate.pdf',
    docOffer: 'Signed_Offer_Letter.pdf',
  });

  const [validationError, setValidationError] = useState('');

  if (!isOpen) return null;

  const steps = [
    { number: 1, title: 'Basic Information' },
    { number: 2, title: 'Contact Information' },
    { number: 3, title: 'Employment Information' },
    { number: 4, title: 'Organization Information' },
    { number: 5, title: 'Emergency Contact' },
    { number: 6, title: 'Documents' },
    { number: 7, title: 'Review & Submit' },
  ];

  const handleNext = () => {
    setValidationError('');
    if (currentStep === 1) {
      if (!formData.firstName.trim() || !formData.lastName.trim()) {
        setValidationError('First Name and Last Name are required.');
        return;
      }
    } else if (currentStep === 2) {
      if (!formData.personalEmail || !formData.officialEmail || !formData.mobile) {
        setValidationError('Official Email and Mobile Number are required.');
        return;
      }
    } else if (currentStep === 5) {
      if (!formData.emergencyName || !formData.emergencyMobile) {
        setValidationError('Emergency contact name and phone number are required.');
        return;
      }
    }
    setCurrentStep((prev) => Math.min(prev + 1, 7));
  };

  const handlePrev = () => {
    setValidationError('');
    setCurrentStep((prev) => Math.max(prev - 1, 1));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newEmp: Omit<Employee, '_id'> = {
      organizationId: 'org_acme_india_01',
      employeeId: formData.employeeId,
      firstName: formData.firstName,
      middleName: formData.middleName,
      lastName: formData.lastName,
      preferredName: formData.preferredName || formData.firstName,
      gender: formData.gender,
      dateOfBirth: formData.dateOfBirth,
      maritalStatus: formData.maritalStatus,
      bloodGroup: formData.bloodGroup,
      nationality: formData.nationality,
      personalEmail: formData.personalEmail,
      officialEmail: formData.officialEmail,
      mobile: formData.mobile,
      avatarUrl: formData.gender === 'female'
        ? 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=256&h=256&q=80'
        : 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=256&h=256&q=80',
      dateOfJoining: formData.dateOfJoining,
      confirmationDate: formData.confirmationDate,
      employmentStatus: formData.employmentStatus,
      employmentType: formData.employmentType,
      departmentId: formData.departmentId,
      departmentName: DEPARTMENTS.find((d) => d._id === formData.departmentId)?.name || 'Engineering',
      designationId: formData.designationId,
      designationTitle: formData.designationTitle,
      jobLevel: formData.jobLevel,
      reportingManagerName: formData.reportingManagerName,
      businessUnit: formData.businessUnit,
      locationId: formData.locationId,
      locationName: LOCATIONS.find((l) => l._id === formData.locationId)?.name || '',
      costCenter: formData.costCenter,
      shiftId: formData.shiftId,
      shiftName: SHIFTS.find((s) => s._id === formData.shiftId)?.name || 'General Shift',
      weeklyOff: formData.weeklyOff,
      probationMonths: formData.probationMonths,
      noticePeriodDays: formData.noticePeriodDays,
      addresses: {
        current: formData.currentAddress || '104, Outer Ring Road, Bellandur',
        permanent: formData.permanentAddress || '104, Outer Ring Road, Bellandur',
        city: formData.city,
        state: formData.state,
        pincode: formData.pincode,
        country: formData.country,
      },
      emergencyContacts: [
        {
          name: formData.emergencyName,
          relationship: formData.emergencyRelationship,
          mobile: formData.emergencyMobile,
        },
      ],
      documents: [
        { id: 'doc_1', title: 'National ID Proof', category: 'id_proof', fileName: formData.docIdProof, uploadedAt: '2026-09-29' },
        { id: 'doc_2', title: 'Education Credential', category: 'education', fileName: formData.docEducation, uploadedAt: '2026-09-29' },
      ],
    };

    const saved = await hrmsService.createEmployee(newEmp);
    setCreatedEmp(saved);
    setSubmitted(true);
    onSuccess(saved);
  };

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 bg-slate-50 dark:bg-slate-900/60">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              New Employee Onboarding Wizard
            </h2>
            <p className="text-xs text-slate-500">
              Step {currentStep} of 7 · {steps[currentStep - 1].title}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Progress Tracker */}
        <div className="px-6 py-3 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto shrink-0 scrollbar-none">
          <div className="flex items-center justify-between min-w-[550px]">
            {steps.map((s, idx) => (
              <React.Fragment key={s.number}>
                <div className="flex items-center gap-1.5">
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold ${
                      currentStep === s.number
                        ? 'bg-indigo-600 text-white'
                        : currentStep > s.number
                        ? 'bg-emerald-500 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                    }`}
                  >
                    {currentStep > s.number ? <Check className="w-3.5 h-3.5" /> : s.number}
                  </div>
                  <span
                    className={`text-[11px] ${
                      currentStep === s.number
                        ? 'font-semibold text-slate-900 dark:text-slate-100'
                        : 'text-slate-400'
                    }`}
                  >
                    {s.title}
                  </span>
                </div>
                {idx < steps.length - 1 && (
                  <div className="w-6 h-0.5 bg-slate-200 dark:bg-slate-800 mx-1" />
                )}
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Body Content */}
        <div className="p-6 overflow-y-auto flex-1 text-xs">
          {submitted ? (
            <div className="py-12 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center ring-8 ring-emerald-50 dark:ring-emerald-900/20">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Employee Successfully Onboarded!
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Created master record for <strong>{createdEmp?.firstName} {createdEmp?.lastName}</strong> ({createdEmp?.employeeId}). Shift, holiday calendar, and biometric ID mappings have been initiated.
              </p>
              <div className="pt-4 flex justify-center gap-3">
                <button
                  onClick={onClose}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-medium cursor-pointer shadow-xs"
                >
                  Return to Employee Directory
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {validationError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{validationError}</span>
                </div>
              )}

              {/* Step 1: Basic Information */}
              {currentStep === 1 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Employee ID
                      </label>
                      <input
                        type="text"
                        value={formData.employeeId}
                        readOnly
                        className="w-full p-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-500 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        First Name *
                      </label>
                      <input
                        type="text"
                        value={formData.firstName}
                        onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                        placeholder="e.g. Shalini"
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Last Name *
                      </label>
                      <input
                        type="text"
                        value={formData.lastName}
                        onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                        placeholder="e.g. Kapoor"
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Gender
                      </label>
                      <select
                        value={formData.gender}
                        onChange={(e) => setFormData({ ...formData, gender: e.target.value as Gender })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="female">Female</option>
                        <option value="male">Male</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Date of Birth
                      </label>
                      <input
                        type="date"
                        value={formData.dateOfBirth}
                        onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Blood Group
                      </label>
                      <select
                        value={formData.bloodGroup}
                        onChange={(e) => setFormData({ ...formData, bloodGroup: e.target.value as BloodGroup })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="A+">A+</option>
                        <option value="A-">A-</option>
                        <option value="B+">B+</option>
                        <option value="B-">B-</option>
                        <option value="O+">O+</option>
                        <option value="O-">O-</option>
                        <option value="AB+">AB+</option>
                        <option value="AB-">AB-</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Step 2: Contact Information */}
              {currentStep === 2 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Personal Email
                      </label>
                      <input
                        type="email"
                        value={formData.personalEmail}
                        onChange={(e) => setFormData({ ...formData, personalEmail: e.target.value })}
                        placeholder="shalini.k@gmail.com"
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Official Email *
                      </label>
                      <input
                        type="email"
                        value={formData.officialEmail}
                        onChange={(e) => setFormData({ ...formData, officialEmail: e.target.value })}
                        placeholder="shalini.kapoor@acmetechnologies.in"
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Mobile Phone Number *
                      </label>
                      <input
                        type="text"
                        value={formData.mobile}
                        onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                        placeholder="+91 98450 12345"
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        City & Pincode
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={formData.city}
                          onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                          className="p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="text"
                          value={formData.pincode}
                          onChange={(e) => setFormData({ ...formData, pincode: e.target.value })}
                          className="p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                      Residential Address
                    </label>
                    <textarea
                      rows={2}
                      value={formData.currentAddress}
                      onChange={(e) => setFormData({ ...formData, currentAddress: e.target.value })}
                      placeholder="Address"
                      className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              {/* Step 3: Employment Information */}
              {currentStep === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Date of Joining
                      </label>
                      <input
                        type="date"
                        value={formData.dateOfJoining}
                        onChange={(e) => setFormData({ ...formData, dateOfJoining: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Employment Status
                      </label>
                      <select
                        value={formData.employmentStatus}
                        onChange={(e) => setFormData({ ...formData, employmentStatus: e.target.value as EmploymentStatus })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="probation">Probation</option>
                        <option value="active">Active Confirmed</option>
                        <option value="notice_period">Notice Period</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Employment Type
                      </label>
                      <select
                        value={formData.employmentType}
                        onChange={(e) => setFormData({ ...formData, employmentType: e.target.value as EmploymentType })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="full_time">Full Time</option>
                        <option value="contract">Contract</option>
                        <option value="intern">Intern</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Job Level
                      </label>
                      <input
                        type="text"
                        value={formData.jobLevel}
                        onChange={(e) => setFormData({ ...formData, jobLevel: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Probation (Months)
                      </label>
                      <input
                        type="number"
                        value={formData.probationMonths}
                        onChange={(e) => setFormData({ ...formData, probationMonths: Number(e.target.value) })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Notice Period (Days)
                      </label>
                      <input
                        type="number"
                        value={formData.noticePeriodDays}
                        onChange={(e) => setFormData({ ...formData, noticePeriodDays: Number(e.target.value) })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Step 4: Organization Information */}
              {currentStep === 4 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Department
                      </label>
                      <select
                        value={formData.departmentId}
                        onChange={(e) => setFormData({ ...formData, departmentId: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {DEPARTMENTS.map((d) => (
                          <option key={d._id} value={d._id}>{d.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Work Location
                      </label>
                      <select
                        value={formData.locationId}
                        onChange={(e) => setFormData({ ...formData, locationId: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {LOCATIONS.map((l) => (
                          <option key={l._id} value={l._id}>{l.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Designation Title
                      </label>
                      <input
                        type="text"
                        value={formData.designationTitle}
                        onChange={(e) => setFormData({ ...formData, designationTitle: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Assigned Shift
                      </label>
                      <select
                        value={formData.shiftId}
                        onChange={(e) => setFormData({ ...formData, shiftId: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {SHIFTS.map((s) => (
                          <option key={s._id} value={s._id}>{s.name} ({s.startTime} - {s.endTime})</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Step 5: Emergency Contact */}
              {currentStep === 5 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Contact Person Name *
                      </label>
                      <input
                        type="text"
                        value={formData.emergencyName}
                        onChange={(e) => setFormData({ ...formData, emergencyName: e.target.value })}
                        placeholder="e.g. Ramesh Kapoor"
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Relationship
                      </label>
                      <select
                        value={formData.emergencyRelationship}
                        onChange={(e) => setFormData({ ...formData, emergencyRelationship: e.target.value })}
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="Parent">Parent</option>
                        <option value="Spouse">Spouse</option>
                        <option value="Sibling">Sibling</option>
                        <option value="Guardian">Guardian</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                        Mobile Number *
                      </label>
                      <input
                        type="text"
                        value={formData.emergencyMobile}
                        onChange={(e) => setFormData({ ...formData, emergencyMobile: e.target.value })}
                        placeholder="+91 98450 99881"
                        className="w-full p-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        required
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Step 6: Documents */}
              {currentStep === 6 && (
                <div className="space-y-3">
                  <p className="text-slate-500 mb-2">
                    Default statutory onboarding documents uploaded & verified for this demo candidate:
                  </p>
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-indigo-500" />
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">National ID Proof</div>
                        <div className="text-[11px] text-slate-400">{formData.docIdProof}</div>
                      </div>
                    </div>
                    <span className="text-[11px] text-emerald-500 font-medium">Ready</span>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-indigo-500" />
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">Education Certificate</div>
                        <div className="text-[11px] text-slate-400">{formData.docEducation}</div>
                      </div>
                    </div>
                    <span className="text-[11px] text-emerald-500 font-medium">Ready</span>
                  </div>
                </div>
              )}

              {/* Step 7: Review & Submit */}
              {currentStep === 7 && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-800">
                    <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm mb-3">
                      Review Master Record Prior to Dispatch
                    </h3>
                    <dl className="grid grid-cols-2 gap-y-2 text-xs">
                      <div>
                        <span className="text-slate-400">Employee ID:</span>{' '}
                        <strong className="text-slate-900 dark:text-slate-100">{formData.employeeId}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Full Name:</span>{' '}
                        <strong className="text-slate-900 dark:text-slate-100">{formData.firstName} {formData.lastName}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Official Email:</span>{' '}
                        <span className="text-slate-900 dark:text-slate-100">{formData.officialEmail}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Mobile:</span>{' '}
                        <span className="text-slate-900 dark:text-slate-100">{formData.mobile}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Department:</span>{' '}
                        <span className="text-slate-900 dark:text-slate-100">{formData.departmentName}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Designation:</span>{' '}
                        <span className="text-slate-900 dark:text-slate-100">{formData.designationTitle}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Location:</span>{' '}
                        <span className="text-slate-900 dark:text-slate-100">{formData.locationName}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Joining Date:</span>{' '}
                        <span className="text-slate-900 dark:text-slate-100">{formData.dateOfJoining}</span>
                      </div>
                    </dl>
                  </div>
                </div>
              )}

              {/* Navigation Controls */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <button
                  type="button"
                  disabled={currentStep === 1}
                  onClick={handlePrev}
                  className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium disabled:opacity-30 cursor-pointer flex items-center gap-1"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>

                {currentStep < 7 ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium cursor-pointer flex items-center gap-1 shadow-xs"
                  >
                    <span>Proceed to Step {currentStep + 1}</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold cursor-pointer shadow-sm flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4" />
                    <span>Confirm & Create Employee</span>
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
