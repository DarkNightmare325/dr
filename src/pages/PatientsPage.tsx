/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { printElement } from '../utils/printing';
import {
  Search,
  UserPlus,
  User,
  Phone,
  Calendar,
  Shield,
  AlertTriangle,
  FileText,
  Save,
  RotateCcw,
  Pencil,
  Trash2,
  Check,
  ChevronDown,
  Lock,
  Printer,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { ToothNumberDisplay } from '../components/dental/ToothNumberDisplay';
import { ReferralCapBreakdown } from '../components/treatments/ReferralCapBreakdown';
import { canViewPatientAccountBalances as hasPatientBalanceVisibility, hasPermission } from '../utils/authorization';
import { Patient, TreatmentRecord, PaymentRecord, Appointment } from '../types';
import { toPersianDigits, toEnglishDigits, formatRial, formatCurrencyWithCommas, getCurrentJalaliDate, maskIranianNationalId, parseRialInput } from '../utils/jalali';
import { validatePatientNationalId } from '../utils/patientValidation';
import { isValidJalaliDate } from '../utils/financialValidation';
import { createRecordId } from '../utils/ids';

export const PatientsPage: React.FC = () => {
  const {
    activePatient,
    setActivePatient,
    queryPatients,
    getPatientOrganizationOptions,
    addPatient,
    updatePatient,
    updateTreatment,
    deleteTreatment,
    updatePayment,
    deletePayment,
    getOptionsFor,
    insurers,
    staffList,
    queryAppointments,
    getPatientTreatments,
    getPatientPayments,
    currentUser,
  } = useClinic();

  const [searchInput, setSearchInput] = useState('');
  const [searchError, setSearchError] = useState('');
  const [searchResults, setSearchResults] = useState<Patient[] | null>(null);
  const [searchResultsTotal, setSearchResultsTotal] = useState(0);
  const [searchResultsQuery, setSearchResultsQuery] = useState('');
  const [searchResultsPage, setSearchResultsPage] = useState(1);
  const [searchResultsHasMore, setSearchResultsHasMore] = useState(false);
  const [searchResultsLoading, setSearchResultsLoading] = useState(false);
  const searchRequestRef = useRef(0);
  const [patientDirectoryRows, setPatientDirectoryRows] = useState<Patient[]>([]);
  const [patientDirectoryTotal, setPatientDirectoryTotal] = useState(0);
  const [patientDirectoryLoading, setPatientDirectoryLoading] = useState(false);
  const [organizationSuggestions, setOrganizationSuggestions] = useState<string[]>([]);
  const patientDirectoryPageSize = 8;
  const patientSearchPageSize = 25;
  // Receptionists land directly on the active patient-file list; no search is required.
  const [showAllPatients, setShowAllPatients] = useState(() => currentUser?.role === 'receptionist');
  const [allPatientsPage, setAllPatientsPage] = useState(1);
  const [tableFilter, setTableFilter] = useState('');
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  useEffect(() => {
    if (currentUser?.role !== 'receptionist') return;
    setActivePatient(null);
    setSearchResults(null);
    setSearchError('');
    setShowAllPatients(true);
  }, [currentUser?.id, currentUser?.role, setActivePatient]);
  const [activeTab, setActiveTab] = useState<'summary' | 'appointments' | 'treatments' | 'payments' | 'edit'>('summary');
  const [patientAppointmentRows, setPatientAppointmentRows] = useState<Appointment[]>([]);
  const [patientAppointmentTotal, setPatientAppointmentTotal] = useState(0);
  const [patientAppointmentHasMore, setPatientAppointmentHasMore] = useState(false);
  const [patientAppointmentLoading, setPatientAppointmentLoading] = useState(false);
  const [patientAppointmentPage, setPatientAppointmentPage] = useState(1);
  const patientAppointmentPageSize = 100;
  const [patientTreatmentRows, setPatientTreatmentRows] = useState<TreatmentRecord[]>([]);
  const [patientPaymentRows, setPatientPaymentRows] = useState<PaymentRecord[]>([]);
  const [patientTreatmentPage, setPatientTreatmentPage] = useState(1);
  const [patientPaymentPage, setPatientPaymentPage] = useState(1);
  const [patientActivityRefresh, setPatientActivityRefresh] = useState(0);
  const [patientTreatmentTotal, setPatientTreatmentTotal] = useState(0);
  const [patientPaymentTotal, setPatientPaymentTotal] = useState(0);
  const [patientTreatmentHasMore, setPatientTreatmentHasMore] = useState(false);
  const [patientPaymentHasMore, setPatientPaymentHasMore] = useState(false);
  const [patientTreatmentLoading, setPatientTreatmentLoading] = useState(false);
  const [patientPaymentLoading, setPatientPaymentLoading] = useState(false);
  const patientActivityPageSize = 100;
  const patientActivityLoading = patientTreatmentLoading || patientPaymentLoading;

  useEffect(() => {
    setPatientTreatmentPage(1);
    setPatientPaymentPage(1);
    setPatientAppointmentPage(1);
  }, [activePatient?.fileNumber]);

  useEffect(() => {
    const fileNumber = activePatient?.fileNumber;
    if (!fileNumber || activeTab !== 'appointments') {
      setPatientAppointmentRows([]);
      setPatientAppointmentTotal(0);
      setPatientAppointmentHasMore(false);
      setPatientAppointmentLoading(false);
      return;
    }
    let active = true;
    setPatientAppointmentLoading(true);
    queryAppointments({
      dateStart: '1300/01/01',
      dateEnd: '1499/12/29',
      fileNumber,
      limit: patientAppointmentPageSize,
      offset: (patientAppointmentPage - 1) * patientAppointmentPageSize,
    }).then(page => {
      if (!active) return;
      setPatientAppointmentRows(page.records);
      setPatientAppointmentTotal(page.total);
      setPatientAppointmentHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load patient appointment page:', error);
      if (active) {
        setPatientAppointmentRows([]);
        setPatientAppointmentTotal(0);
        setPatientAppointmentHasMore(false);
      }
    }).finally(() => {
      if (active) setPatientAppointmentLoading(false);
    });
    return () => { active = false; };
  }, [activePatient?.fileNumber, activeTab, patientAppointmentPage, queryAppointments]);

  useEffect(() => {
    const fileNumber = activePatient?.fileNumber;
    if (!fileNumber || activeTab !== 'treatments') {
      setPatientTreatmentRows([]);
      setPatientTreatmentTotal(0);
      setPatientTreatmentHasMore(false);
      setPatientTreatmentLoading(false);
      return;
    }
    let active = true;
    setPatientTreatmentLoading(true);
    getPatientTreatments(fileNumber, {
      limit: patientActivityPageSize,
      offset: (patientTreatmentPage - 1) * patientActivityPageSize,
    }).then(page => {
      if (!active) return;
      setPatientTreatmentRows(page.records);
      setPatientTreatmentTotal(page.total);
      setPatientTreatmentHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load patient treatment page:', error);
      if (active) {
        setPatientTreatmentRows([]);
        setPatientTreatmentTotal(0);
        setPatientTreatmentHasMore(false);
      }
    }).finally(() => {
      if (active) setPatientTreatmentLoading(false);
    });
    return () => { active = false; };
  }, [activePatient?.fileNumber, activeTab, patientTreatmentPage, patientActivityRefresh, getPatientTreatments]);

  useEffect(() => {
    const fileNumber = activePatient?.fileNumber;
    if (!fileNumber || activeTab !== 'payments') {
      setPatientPaymentRows([]);
      setPatientPaymentTotal(0);
      setPatientPaymentHasMore(false);
      setPatientPaymentLoading(false);
      return;
    }
    let active = true;
    setPatientPaymentLoading(true);
    getPatientPayments(fileNumber, {
      limit: patientActivityPageSize,
      offset: (patientPaymentPage - 1) * patientActivityPageSize,
    }).then(page => {
      if (!active) return;
      setPatientPaymentRows(page.records);
      setPatientPaymentTotal(page.total);
      setPatientPaymentHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load patient payment page:', error);
      if (active) {
        setPatientPaymentRows([]);
        setPatientPaymentTotal(0);
        setPatientPaymentHasMore(false);
      }
    }).finally(() => {
      if (active) setPatientPaymentLoading(false);
    });
    return () => { active = false; };
  }, [activePatient?.fileNumber, activeTab, patientPaymentPage, patientActivityRefresh, getPatientPayments]);

  const [newReferralInsurerId, setNewReferralInsurerId] = useState('');
  const [newReferralNumber, setNewReferralNumber] = useState('');
  const [newReferralDate, setNewReferralDate] = useState(getCurrentJalaliDate());
  const [newReferralFranchisePercent, setNewReferralFranchisePercent] = useState('');
  const [newReferralCapAmount, setNewReferralCapAmount] = useState('');
  const [referralFranchiseDrafts, setReferralFranchiseDrafts] = useState<Record<string, string>>({});
  const [referralCapDrafts, setReferralCapDrafts] = useState<Record<string, string>>({});
  const [referralError, setReferralError] = useState('');
  const [editingTreatment, setEditingTreatment] = useState<TreatmentRecord | null>(null);
  const [editingPatientPayment, setEditingPatientPayment] = useState<PaymentRecord | null>(null);
  const [patientPaymentEditForm, setPatientPaymentEditForm] = useState({ netAmount: '', cashAmount: '', cardAmount: '', paymentMethod: '', trackingNumber: '', dateJalali: '', time: '', notes: '' });
  const [treatmentEditForm, setTreatmentEditForm] = useState({ serviceName: '', serviceCode: '', toothNumber: '', dateJalali: '', time: '', doctorId: '', assistantId: '', grossAmount: '', discount: '', discountReason: '', notes: '', isHiddenFromReception: false, isInsuranceOnly: false });

  useEffect(() => {
    setNewReferralInsurerId('');
    setNewReferralNumber('');
    setNewReferralDate(getCurrentJalaliDate());
    setNewReferralFranchisePercent('');
    setNewReferralCapAmount('');
    setReferralFranchiseDrafts({});
    setReferralCapDrafts({});
    setReferralError('');
  }, [activePatient?.id]);

  const canEnterPatientModule = hasPermission(currentUser, 'access_patients_page');
  const canViewPatientPageHeader = canEnterPatientModule && hasPermission(currentUser, 'view_patient_page_header');
  const canViewPatientData = canEnterPatientModule && hasPermission(currentUser, 'view_patients');
  const canCreatePatients = canEnterPatientModule && hasPermission(currentUser, 'create_patients');
  const canEditPatients = canEnterPatientModule && hasPermission(currentUser, 'edit_patients');
  const canDeletePatients = canEnterPatientModule && hasPermission(currentUser, 'delete_patients');
  const canUsePatientSearch = canEnterPatientModule && (
    (canViewPatientData && hasPermission(currentUser, 'view_patient_search')) ||
    hasPermission(currentUser, 'open_patient_record') || canEditPatients || canDeletePatients
  );
  const canViewPatientList = canViewPatientData && hasPermission(currentUser, 'view_patient_list');
  useEffect(() => {
    if (!canViewPatientList) {
      setPatientDirectoryTotal(0);
      return;
    }
    if (showAllPatients && !activePatient && !isCreatingNew) return;
    let active = true;
    queryPatients({ limit: 1, offset: 0, includeInactive: true })
      .then(result => { if (active) setPatientDirectoryTotal(result.total); })
      .catch(error => {
        console.error('Could not load total patient count:', error);
        if (active) setPatientDirectoryTotal(0);
      });
    return () => { active = false; };
  }, [canViewPatientList, showAllPatients, activePatient?.id, isCreatingNew, queryPatients]);

  useEffect(() => {
    if (!canViewPatientList) {
      setOrganizationSuggestions([]);
      return;
    }
    let active = true;
    getPatientOrganizationOptions(200).then(values => {
      if (active) setOrganizationSuggestions(values);
    }).catch(error => {
      console.error('Could not load patient organization suggestions:', error);
      if (active) setOrganizationSuggestions([]);
    });
    return () => { active = false; };
  }, [canViewPatientList, getPatientOrganizationOptions]);

  useEffect(() => {
    if (!canViewPatientList || !showAllPatients || activePatient || isCreatingNew) {
      setPatientDirectoryRows([]);
      setPatientDirectoryTotal(0);
      setPatientDirectoryLoading(false);
      return;
    }
    let active = true;
    setPatientDirectoryLoading(true);
    queryPatients({
      query: tableFilter,
      limit: patientDirectoryPageSize,
      offset: (allPatientsPage - 1) * patientDirectoryPageSize,
      includeInactive: true,
    }).then(result => {
      if (!active) return;
      setPatientDirectoryRows(result.records);
      setPatientDirectoryTotal(result.total);
    }).catch(error => {
      console.error('Could not load patient directory page:', error);
      if (active) {
        setPatientDirectoryRows([]);
        setPatientDirectoryTotal(0);
      }
    }).finally(() => {
      if (active) setPatientDirectoryLoading(false);
    });
    return () => { active = false; };
  }, [
    canViewPatientList, showAllPatients, activePatient?.id, isCreatingNew,
    tableFilter, allPatientsPage, queryPatients,
  ]);


  const canOpenPatientRecord = canEnterPatientModule &&
    (canViewPatientData || hasPermission(currentUser, 'open_patient_record') || canEditPatients || canDeletePatients);
  const canPrintPatientFile = canOpenPatientRecord && hasPermission(currentUser, 'print_patients');
  const canViewFullNationalId = canOpenPatientRecord && hasPermission(currentUser, 'view_national_id');
  const canViewFinance = canOpenPatientRecord && hasPermission(currentUser, 'view_financial_balance');
  const canViewPatientBalances = canOpenPatientRecord && hasPatientBalanceVisibility(currentUser);
  const canViewAppointments = canOpenPatientRecord && hasPermission(currentUser, 'view_appointments');
  const canViewTreatments = canOpenPatientRecord && hasPermission(currentUser, 'view_treatments');
  const canViewPayments = canOpenPatientRecord && hasPermission(currentUser, 'view_payments');
  const canViewPatientMedicalHistory = canOpenPatientRecord && hasPermission(currentUser, 'view_patient_medical_history');
  const canEditPatientMedicalHistory = canOpenPatientRecord && hasPermission(currentUser, 'edit_patient_medical_history');
  const canAccessPatientMedicalHistory = canViewPatientMedicalHistory || canEditPatientMedicalHistory;
  const canEditTreatments = canOpenPatientRecord && hasPermission(currentUser, 'edit_treatments');
  const canDeleteTreatments = canOpenPatientRecord && hasPermission(currentUser, 'delete_treatments');
  const canEditTreatmentFinancials = canOpenPatientRecord && hasPermission(currentUser, 'edit_treatment_financials') && hasPermission(currentUser, 'view_financial_balance');
  const canEditHiddenTreatmentFlags = canOpenPatientRecord && hasPermission(currentUser, 'view_hidden_treatments') && hasPermission(currentUser, 'manage_hidden_treatments');
  const canEditInsuranceTreatmentFlags = canOpenPatientRecord && hasPermission(currentUser, 'view_insurance_only_treatments') && hasPermission(currentUser, 'edit_insurance_only_treatments');
  const canEditTreatmentRecord = canEditTreatments || canEditTreatmentFinancials || canEditHiddenTreatmentFlags || canEditInsuranceTreatmentFlags;
  const canEditPayments = canOpenPatientRecord && hasPermission(currentUser, 'edit_payments');
  const canDeletePayments = canOpenPatientRecord && hasPermission(currentUser, 'delete_payments');
  const canAccessPaymentRecords = canViewPayments || canEditPayments || canDeletePayments;
  const canAccessTreatmentRecords = canViewTreatments || canEditTreatmentRecord || canDeleteTreatments;
  const canPrintPatientTreatments = canViewTreatments && hasPermission(currentUser, 'print_treatments');
  const canPrintPatientAppointments = canViewAppointments && hasPermission(currentUser, 'print_appointments');
  const canPrintPatientPayments = canViewPayments && hasPermission(currentUser, 'print_payments');
  const canViewInsurance = canViewTreatments && hasPermission(currentUser, 'view_insurance');
  const canViewReferralLetters = canOpenPatientRecord && hasPermission(currentUser, 'view_referral_letters');
  const canCreateReferralLetters = canOpenPatientRecord && hasPermission(currentUser, 'create_referral_letters');
  const canEditReferralLetters = canOpenPatientRecord && hasPermission(currentUser, 'edit_referral_letters');
  const canDeleteReferralLetters = canOpenPatientRecord && hasPermission(currentUser, 'delete_referral_letters');
  const canAccessReferralLetters = canViewReferralLetters || canCreateReferralLetters || canEditReferralLetters || canDeleteReferralLetters;
  const canPrintReferralLetters = canViewReferralLetters && hasPermission(currentUser, 'print_referral_letters');

  const maskNationalId = (nid: string) =>
    canViewFullNationalId ? toPersianDigits(nid) : toPersianDigits(maskIranianNationalId(nid));

  // Form states - strictly starts BLANK as required by Section 12.1 and 13.1
  const [formData, setFormData] = useState({
    nationalId: '',
    firstName: '',
    lastName: '',
    fatherName: '',
    birthDateJalali: '',
    gender: '' as 'مرد' | 'زن' | '',
    phone: '',
    mobile: '',
    address: '',
    organizationName: '',
    job: '',
    education: '',
    maritalStatus: '',
    acquaintance: '',
    referrer: '',
    primaryDoctorId: '',
    primaryDoctorName: '',
    insuranceExpiry: '',
    drugAllergies: '',
    chronicDiseases: '',
    currentMedications: '',
    imagingHandedToReception: false,
    notes: '',
  });

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Doctors list
  const doctors = staffList.filter((s) => s.role === 'doctor' && s.status === 'active');

  // Configurable Dropdown options
  const educationOptions = getOptionsFor('education');
  const maritalOptions = getOptionsFor('maritalStatus');
  const jobOptions = getOptionsFor('job');
  const acquaintanceOptions = getOptionsFor('acquaintance');


  const clearReferralLetterDrafts = (letterId: string) => {
    setReferralFranchiseDrafts((previous) => {
      const next = { ...previous };
      delete next[letterId];
      return next;
    });
    setReferralCapDrafts((previous) => {
      const next = { ...previous };
      delete next[letterId];
      return next;
    });
  };

  const handleSaveReferralFranchise = (letterId: string) => {
    if (!activePatient || !canEditReferralLetters) return;
    const existingLetters = activePatient.referralLetters ?? [];
    const existingLetter = existingLetters.find((letter) => letter.id === letterId);
    if (!existingLetter) {
      alert('معرفی‌نامه موردنظر پیدا نشد.');
      return;
    }

    const hasFranchiseDraft = Object.prototype.hasOwnProperty.call(referralFranchiseDrafts, letterId);
    const hasCapDraft = Object.prototype.hasOwnProperty.call(referralCapDrafts, letterId);
    const franchisePercent = hasFranchiseDraft ? Number(referralFranchiseDrafts[letterId]) : existingLetter.franchisePercent;
    const capDraft = hasCapDraft ? referralCapDrafts[letterId].trim() : undefined;
    const insuranceCapAmount = hasCapDraft
      ? (capDraft ? parseRialInput(capDraft) : undefined)
      : existingLetter.insuranceCapAmount;
    const franchiseChanged = franchisePercent !== existingLetter.franchisePercent;
    const capChanged = insuranceCapAmount !== existingLetter.insuranceCapAmount;

    if (franchiseChanged && (typeof franchisePercent !== 'number' || !Number.isFinite(franchisePercent) || franchisePercent < 0 || franchisePercent > 100)) {
      alert('درصد فرانشیز باید عددی بین صفر تا صد باشد.');
      return;
    }
    if (capChanged && (!Number.isSafeInteger(insuranceCapAmount) || (insuranceCapAmount ?? 0) <= 0)) {
      alert('سقف تعهد باید یک مبلغ صحیح و بزرگ‌تر از صفر باشد.');
      return;
    }
    if (!franchiseChanged && !capChanged) {
      clearReferralLetterDrafts(letterId);
      return;
    }

    const nextLetters = existingLetters.map((letter) =>
      letter.id === letterId ? { ...letter, franchisePercent, insuranceCapAmount } : letter
    );
    const saved = updatePatient(activePatient.id, { referralLetters: nextLetters });
    if (!saved) {
      alert('ذخیره تنظیمات معرفی‌نامه انجام نشد. مجوز و اطلاعات واردشده را بررسی کنید.');
      return;
    }
    clearReferralLetterDrafts(letterId);
  };

  const handleDeleteReferralLetter = (letterId: string) => {
    if (!activePatient || !canDeleteReferralLetters) return;
    if (!confirm('این معرفی‌نامه از پرونده بیمار حذف شود؟')) return;
    const previousLetters = activePatient.referralLetters ?? [];
    const nextLetters = previousLetters.filter(letter => letter.id !== letterId);
    if (nextLetters.length !== previousLetters.length - 1) return;
    const updated = updatePatient(activePatient.id, { referralLetters: nextLetters });
    if (!updated) {
      alert('حذف معرفی‌نامه انجام نشد. مجوز یا وضعیت پرونده را بررسی کنید.');
    }
  };

  const handleAddReferralLetter = () => {
    if (!activePatient || !canCreateReferralLetters) return;
    const insurer = insurers.find((item) => item.id === newReferralInsurerId && item.isActive);
    const number = newReferralNumber.trim();
    const dateJalali = toEnglishDigits(newReferralDate.trim());
    const franchisePercent = Number(newReferralFranchisePercent);
    const insuranceCapAmount = parseRialInput(newReferralCapAmount);
    if (!insurer || !number || !isValidJalaliDate(dateJalali) || !newReferralFranchisePercent.trim() ||
        !Number.isFinite(franchisePercent) || franchisePercent < 0 || franchisePercent > 100 ||
        !Number.isSafeInteger(insuranceCapAmount) || insuranceCapAmount <= 0) {
      setReferralError('بیمه فعال، شماره و تاریخ معتبر، فرانشیز صفر تا صد و سقف تعهد مثبت و معتبر را وارد کنید.');
      return;
    }
    const existingLetters = activePatient.referralLetters ?? [];
    const newLetter = {
      id: createRecordId('ref'),
      insurerId: insurer.id,
      insurerName: insurer.name,
      number,
      dateJalali,
      franchisePercent,
      insuranceCapAmount,
      createdAtJalali: getCurrentJalaliDate(),
    };
    const saved = updatePatient(activePatient.id, { referralLetters: [...existingLetters, newLetter] });
    if (!saved) {
      setReferralError('ثبت معرفی‌نامه انجام نشد؛ مجوزها و اطلاعات واردشده را بررسی کنید.');
      return;
    }
    setNewReferralInsurerId('');
    setNewReferralNumber('');
    setNewReferralDate(getCurrentJalaliDate());
    setNewReferralFranchisePercent('');
    setNewReferralCapAmount('');
    setReferralError('');
  };

  // Search handler: SQLite returns only one bounded result page.
  const handleSearch = async () => {
    if (!canUsePatientSearch) return;
    const query = searchInput.trim();
    setSearchError('');
    setIsCreatingNew(false);
    setShowAllPatients(false);
    setSearchResults(null);
    setSearchResultsTotal(0);
    setSearchResultsQuery(query);
    setSearchResultsPage(1);
    if (!query) {
      setSearchError('لطفاً کد ملی، شماره پرونده، نام یا نام خانوادگی را وارد کنید.');
      return;
    }

    const requestId = ++searchRequestRef.current;
    setSearchResultsLoading(true);
    try {
      const result = await queryPatients({ query, limit: patientSearchPageSize, offset: 0 });
      if (requestId !== searchRequestRef.current) return;
      setSearchResultsTotal(result.total);
      setSearchResultsHasMore(result.hasMore);
      if (result.total === 1 && result.records.length === 1 && canOpenPatientRecord) {
        setActivePatient(result.records[0]);
        setActiveTab('summary');
        populateForm(result.records[0]);
        setSearchResults(null);
        return;
      }
      if (result.records.length > 0) {
        setSearchResults(result.records);
        setActivePatient(null);
        if (result.total === 1 && !canOpenPatientRecord) {
          setSearchError('پرونده پیدا شد؛ اما مجوز بازکردن پرونده برای این حساب فعال نیست.');
        }
      } else {
        setActivePatient(null);
        setSearchError('پرونده‌ای با این مشخصات یافت نشد.');
      }
    } catch (error) {
      if (requestId === searchRequestRef.current) {
        setSearchResults(null);
        setSearchError(error instanceof Error ? error.message : 'جستجوی پرونده ناموفق بود.');
      }
    } finally {
      if (requestId === searchRequestRef.current) setSearchResultsLoading(false);
    }
  };

  const loadSearchResultsPage = async (pageNumber: number) => {
    if (!searchResultsQuery || pageNumber < 1) return;
    const requestId = ++searchRequestRef.current;
    setSearchResultsLoading(true);
    try {
      const result = await queryPatients({
        query: searchResultsQuery,
        limit: patientSearchPageSize,
        offset: (pageNumber - 1) * patientSearchPageSize,
      });
      if (requestId !== searchRequestRef.current) return;
      setSearchResults(result.records);
      setSearchResultsTotal(result.total);
      setSearchResultsHasMore(result.hasMore);
      setSearchResultsPage(pageNumber);
    } catch (error) {
      if (requestId === searchRequestRef.current) {
        setSearchError(error instanceof Error ? error.message : 'دریافت صفحه نتایج جستجو ناموفق بود.');
      }
    } finally {
      if (requestId === searchRequestRef.current) setSearchResultsLoading(false);
    }
  };

  const populateForm = (p: Patient) => {
    setFormData({
      nationalId: p.nationalId,
      firstName: p.firstName,
      lastName: p.lastName,
      fatherName: p.fatherName || '',
      birthDateJalali: p.birthDateJalali || '',
      gender: p.gender,
      phone: p.phone || '',
      mobile: p.mobile,
      address: p.address || '',
      organizationName: p.organizationName || '',
      job: p.job || '',
      education: p.education || '',
      maritalStatus: p.maritalStatus || '',
      acquaintance: p.acquaintance || '',
      referrer: p.referrer || '',
      primaryDoctorId: p.primaryDoctorId,
      primaryDoctorName: p.primaryDoctorName,
      insuranceExpiry: p.insuranceExpiry || '',
      drugAllergies: p.drugAllergies || '',
      chronicDiseases: p.chronicDiseases || '',
      currentMedications: p.currentMedications || '',
      imagingHandedToReception: p.imagingHandedToReception,
      notes: p.notes || '',
    });
  };

  // Start new file (Rule 12.2: preserves national ID if that was searched)
  const handleStartNewPatient = () => {
    if (!canCreatePatients) return;
    setActivePatient(null);
    setIsCreatingNew(true);
    setSearchError('');
    setFormErrors({});

    const normalizedSearch = toEnglishDigits(searchInput.trim());
    const looksLikeNational = normalizedSearch.length === 10 && /^\d+$/.test(normalizedSearch);
    setFormData({
      nationalId: looksLikeNational ? normalizedSearch : '',
      firstName: '',
      lastName: '',
      fatherName: '',
      birthDateJalali: '',
      gender: '',
      phone: '',
      mobile: '',
      address: '',
      organizationName: '',
      job: '',
      education: '',
      maritalStatus: '',
      acquaintance: '',
      referrer: '',
      primaryDoctorId: '',
      primaryDoctorName: '',
      insuranceExpiry: '',
      drugAllergies: '',
      chronicDiseases: '',
      currentMedications: '',
      imagingHandedToReception: false,
      notes: '',
    });
  };

  const handleClearPatientContext = () => {
    if (isCreatingNew || activeTab === 'edit') {
      if (!confirm('آیا از تغییر پرونده و دور انداختن تغییرات ذخیره نشده مطمئن هستید؟')) {
        return;
      }
    }
    setActivePatient(null);
    setIsCreatingNew(false);
    setSearchInput('');
    setSearchError('');
  };

  const handleArchivePatient = () => {
    if (!activePatient || !activePatient.isActive || !canDeletePatients) return;
    const confirmed = confirm(
      `پرونده ${toPersianDigits(activePatient.fileNumber)} بایگانی شود؟ اطلاعات پرونده و سوابق مالی/درمانی حذف فیزیکی نمی‌شوند؛ فقط پرونده از چرخه فعال خارج می‌شود.`
    );
    if (!confirmed) return;
    const archived = updatePatient(activePatient.id, { isActive: false });
    if (!archived) {
      alert('بایگانی پرونده انجام نشد؛ مجوز حذف یا وضعیت پرونده را بررسی کنید.');
      return;
    }
    setActivePatient(null);
    setSearchResults(null);
    setIsCreatingNew(false);
    setSearchError('');
    alert('پرونده با موفقیت بایگانی شد؛ سوابق آن حفظ شده‌اند.');
  };

  // Save new patient or update existing
  const handleSavePatient = (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingNew ? !canCreatePatients : (!canEditPatients && !canEditPatientMedicalHistory)) return;
    if (!isCreatingNew && !canEditPatients) {
      if (!activePatient || !canEditPatientMedicalHistory) return;
      const updated = updatePatient(activePatient.id, {
        drugAllergies: formData.drugAllergies,
        chronicDiseases: formData.chronicDiseases,
        currentMedications: formData.currentMedications,
        imagingHandedToReception: formData.imagingHandedToReception,
      });
      if (!updated) {
        setFormErrors({ medicalHistory: 'ذخیره سوابق پزشکی انجام نشد؛ مجوزها و اطلاعات را بررسی کنید.' });
        return;
      }
      alert('سوابق پزشکی بیمار با موفقیت به‌روزرسانی شد.');
      setActiveTab('summary');
      return;
    }
    const errors: Record<string, string> = {};

    if (!formData.firstName.trim()) errors.firstName = 'نام الزامی است';
    if (!formData.lastName.trim()) errors.lastName = 'نام خانوادگی الزامی است';
    if (!formData.birthDateJalali.trim()) errors.birthDateJalali = 'تاریخ تولد الزامی است';
    if (!formData.gender) errors.gender = 'انتخاب جنسیت الزامی است';
    if (!formData.mobile.trim()) errors.mobile = 'شماره تلفن همراه الزامی است';
    if (!formData.phone.trim()) errors.phone = 'شماره تلفن ثابت الزامی است';
    if (!formData.address.trim()) errors.address = 'آدرس محل سکونت الزامی است';
    if (!formData.primaryDoctorId) errors.primaryDoctorId = 'انتخاب پزشک معالج الزامی است';

    const normalizedNationalId = toEnglishDigits(formData.nationalId.trim());
    const nationalIdError = validatePatientNationalId(normalizedNationalId, {
      existingPatientId: activePatient?.id,
      existingNationalId: activePatient?.nationalId,
      canViewNationalId: canViewFullNationalId,
      patients: [],
    });
    if (nationalIdError) errors.nationalId = nationalIdError;

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    const doctorObj = doctors.find((d) => d.id === formData.primaryDoctorId);
    const doctorName = doctorObj ? doctorObj.fullName : '';

    if (isCreatingNew) {
      const created = addPatient({
        ...formData,
        nationalId: normalizedNationalId,
        primaryDoctorName: doctorName,
      });
      if (!created) {
        setFormErrors({ nationalId: 'ثبت پرونده انجام نشد؛ مجوزها، اطلاعات واردشده و تکراری نبودن کد ملی را بررسی کنید.' });
        return;
      }
      alert(`پرونده بیمار با موفقیت ایجاد شد! شماره پرونده: ${created.fileNumber}`);
      setIsCreatingNew(false);
      setActiveTab('summary');
    } else if (activePatient) {
      const updated = updatePatient(activePatient.id, {
        ...formData,
        nationalId: normalizedNationalId,
        primaryDoctorName: doctorName,
      });
      if (!updated) {
        setFormErrors({ nationalId: 'ذخیره تغییرات انجام نشد؛ مجوز و اعتبار اطلاعات پرونده را بررسی کنید.' });
        return;
      }
      alert('اطلاعات پرونده بیمار با موفقیت ذخیره شد.');
      setActiveTab('summary');
    }
  };

  const beginEditTreatment = (treatment: TreatmentRecord) => {
    if (!canEditTreatmentRecord || treatment.serviceRole === 'insurance_claim') return;
    setEditingTreatment(treatment);
    setTreatmentEditForm({ serviceName: treatment.serviceName, serviceCode: treatment.serviceCode, toothNumber: String(treatment.toothNumber), dateJalali: treatment.dateJalali, time: treatment.time, doctorId: treatment.doctorId, assistantId: treatment.assistantId || '', grossAmount: formatCurrencyWithCommas(String(treatment.grossAmount)), discount: formatCurrencyWithCommas(String(treatment.discount)), discountReason: treatment.discountReason || '', notes: treatment.notes || '', isHiddenFromReception: Boolean(treatment.isHiddenFromReception), isInsuranceOnly: Boolean(treatment.isInsuranceOnly) });
  };

  const saveTreatmentEdit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingTreatment) return;
    const updates: Parameters<typeof updateTreatment>[1] = {
      serviceName: treatmentEditForm.serviceName.trim(), serviceCode: treatmentEditForm.serviceCode.trim(),
      toothNumber: Number(toEnglishDigits(treatmentEditForm.toothNumber)),
      dateJalali: toEnglishDigits(treatmentEditForm.dateJalali.trim()), time: toEnglishDigits(treatmentEditForm.time.trim()),
      doctorId: treatmentEditForm.doctorId, assistantId: treatmentEditForm.assistantId || undefined, notes: treatmentEditForm.notes.trim(),
      ...(currentUser?.role !== 'receptionist' && hasPermission(currentUser, 'view_hidden_treatments') && hasPermission(currentUser, 'manage_hidden_treatments') ? { isHiddenFromReception: treatmentEditForm.isHiddenFromReception } : {}),
      ...(currentUser?.role !== 'receptionist' && hasPermission(currentUser, 'view_insurance_only_treatments') && hasPermission(currentUser, 'edit_insurance_only_treatments') && editingTreatment.insurerId && editingTreatment.referralLetterId && editingTreatment.insuranceClaimServiceName && editingTreatment.insuranceClaimServiceCode && !editingTreatment.isFreeByZeroFranchise ? { isInsuranceOnly: treatmentEditForm.isInsuranceOnly } : {}),
    };
    if (canEditTreatmentFinancials && !editingTreatment.insurerId && !editingTreatment.isFreeByZeroFranchise && !editingTreatment.isInsuranceOnly && !editingTreatment.insuranceClaimBaseAmount) {
      updates.grossAmount = parseRialInput(treatmentEditForm.grossAmount);
      updates.discount = parseRialInput(treatmentEditForm.discount);
      updates.discountReason = treatmentEditForm.discountReason.trim();
    }
    if (!updateTreatment(editingTreatment.id, updates)) { alert('ویرایش درمان انجام نشد؛ مجوزها، تاریخ، مبلغ و اطلاعات پزشک را بررسی کنید.'); return; }
    setPatientActivityRefresh(value => value + 1);
    setEditingTreatment(null);
    alert('اطلاعات درمان با موفقیت اصلاح شد.');
  };

  const handleDeleteTreatment = (treatment: TreatmentRecord) => {
    if (!canDeleteTreatments || !confirm('این درمان حذف شود؟ مانده پرونده نیز اصلاح خواهد شد. درمان‌های بیمه‌ای و متصل به اسناد مطالبه از این مسیر حذف نمی‌شوند.')) return;
    if (!deleteTreatment(treatment.id)) { alert('حذف درمان انجام نشد؛ ممکن است درمان بیمه‌ای باشد یا به سند مطالبه متصل باشد.'); return; }
    setPatientActivityRefresh(value => value + 1);
    alert('درمان حذف شد و مانده پرونده اصلاح گردید.');
  };
  const beginEditPatientPayment = (payment: PaymentRecord) => {
    if (!canEditPayments || payment.installmentPaymentKind || payment.installmentPlanId || payment.installmentId || /پرداخت قسط|پیش‌پرداخت طرح اقساط/.test(payment.notes || '')) return;
    setEditingPatientPayment(payment);
    setPatientPaymentEditForm({ netAmount: formatCurrencyWithCommas(String(payment.netAmount)), cashAmount: formatCurrencyWithCommas(String(payment.cashAmount)), cardAmount: formatCurrencyWithCommas(String(payment.cardAmount)), paymentMethod: payment.paymentMethod, trackingNumber: payment.trackingNumber || '', dateJalali: payment.dateJalali, time: payment.time, notes: payment.notes || '' });
  };

  const savePatientPaymentEdit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingPatientPayment) return;
    const netAmount = parseRialInput(patientPaymentEditForm.netAmount);
    const saved = updatePayment(editingPatientPayment.id, {
      netAmount, grossAmount: netAmount + editingPatientPayment.discount,
      cashAmount: parseRialInput(patientPaymentEditForm.cashAmount),
      cardAmount: parseRialInput(patientPaymentEditForm.cardAmount),
      paymentMethod: patientPaymentEditForm.paymentMethod.trim(), trackingNumber: patientPaymentEditForm.trackingNumber.trim(),
      dateJalali: toEnglishDigits(patientPaymentEditForm.dateJalali.trim()), time: toEnglishDigits(patientPaymentEditForm.time.trim()),
      notes: patientPaymentEditForm.notes.trim(),
    });
    if (!saved) { alert('ویرایش رسید انجام نشد؛ مجوز، تاریخ و مبالغ را بررسی کنید.'); return; }
    setPatientActivityRefresh(value => value + 1);
    setEditingPatientPayment(null);
    alert('رسید پرداخت اصلاح شد و مانده پرونده به‌روزرسانی گردید.');
  };
  const handleVoidPatientPayment = (payment: PaymentRecord) => {
    if (!canDeletePayments) return;
    const note = typeof payment.notes === 'string' ? payment.notes : '';
    const isDownpayment = payment.installmentPaymentKind === 'downpayment' || note.includes('پیش‌پرداخت طرح اقساط');
    const isInstallment = payment.installmentPaymentKind === 'installment' && note.includes('پرداخت قسط') &&
      Boolean(payment.installmentPlanId) && Boolean(payment.installmentId);
    const hasInstallmentLink = payment.installmentPaymentKind !== undefined || Boolean(payment.installmentPlanId) ||
      Boolean(payment.installmentId) || note.includes('پرداخت قسط');
    if (isDownpayment || (hasInstallmentLink && !isInstallment)) {
      alert('رسید پیش‌پرداخت طرح یا رسید با پیوند نامعتبر از این مسیر قابل حذف نیست.');
      return;
    }
    const effect = isInstallment
      ? 'مبلغ به مانده همان قسط برمی‌گردد و ممکن است طرح دوباره فعال شود.'
      : 'مبلغ به مانده حساب بیمار بازگردانده می‌شود.';
    if (!confirm(`رسید شماره ${toPersianDigits(payment.receiptNumber)} حذف شود؟ ${effect} سابقه حذف در گزارش ممیزی حفظ می‌شود.`)) return;
    if (!deletePayment(payment.id)) {
      alert('حذف رسید انجام نشد؛ مجوز و مانده مربوط به بیمار یا قسط را بررسی کنید.');
      return;
    }
    setPatientActivityRefresh(value => value + 1);
    alert(isInstallment ? 'رسید قسط حذف شد و مانده همان قسط اصلاح گردید.' : 'رسید حذف شد و مانده حساب بیمار اصلاح گردید.');
  };

  // Filtered relations
  const patientApts = activePatient ? patientAppointmentRows : [];
  const patientTreatments = activePatient ? patientTreatmentRows.filter((t) => t.serviceRole !== 'insurance_claim') : [];
  const patientPayments = activePatient ? patientPaymentRows : [];

  const allergyValue = activePatient?.drugAllergies?.trim() || '';
  const diseaseValue = activePatient?.chronicDiseases?.trim() || '';
  const medicationValue = activePatient?.currentMedications?.trim() || '';

  return (
    <div className="space-y-4">
      {/* ===================== TOP LOOKUP BAR (Section 12.2) ===================== */}
      {(canViewPatientPageHeader || canUsePatientSearch || canViewPatientList || canCreatePatients) && (
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          {canViewPatientPageHeader && (
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#2B2D39] text-[#59A7F5] flex items-center justify-center">
                <User size={20} />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#F4F3F8]">پرونده بیماران</h2>
                <p className="text-xs text-[#B9B8C8]">
                  جستجو، تشکیل پرونده جدید و مشاهده سوابق درمانی و مالی بیمار
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            {canUsePatientSearch && (
              <>
                {/* Search Input 320px width per spec */}
                <div className="relative w-full sm:w-[320px]">
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                    placeholder="کد ملی یا شماره پرونده را وارد کنید..."
                    className="w-full h-11 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-xs text-[#F4F3F8] placeholder-[#85869A] focus:outline-none focus:border-[#59A7F5] transition-colors"
                  />
                  <Search size={16} className="absolute left-3 top-3 text-[#85869A]" />
                </div>

                <button
                  onClick={handleSearch}
                  className="h-11 px-5 bg-[#343644] hover:bg-[#3D4050] text-[#F4F3F8] text-xs font-semibold rounded-xl border border-[#3D4050] transition-colors cursor-pointer shrink-0"
                >
                  جستجو
                </button>
              </>
            )}

            {canViewPatientList && (
              <button
                onClick={() => {
                  setShowAllPatients((prev) => !prev);
                  setSearchResults(null);
                  setSearchError('');
                }}
                className={`h-11 px-4 text-xs font-semibold rounded-xl border transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  showAllPatients
                    ? 'bg-[#59A7F5] text-white border-[#59A7F5]'
                    : 'bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] border-[#3D4050]'
                }`}
              >
                <FileText size={15} />
                <span>نمایش همه پرونده‌ها ({toPersianDigits(patientDirectoryTotal)})</span>
              </button>
            )}

            {canCreatePatients && <button
              onClick={handleStartNewPatient}
              className="h-11 px-4 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-semibold rounded-xl shadow-sm transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <UserPlus size={15} />
              <span>پرونده جدید</span>
            </button>}
          </div>
        </div>

        {/* Search Error Message */}
        {searchError && (
          <div className="mt-4 p-3 rounded-xl bg-[#EF5B6B]/15 border border-[#EF5B6B]/40 text-[#EF5B6B] text-xs flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle size={15} />
              <span>{searchError}</span>
            </div>
            {canCreatePatients && <button
              onClick={handleStartNewPatient}
              className="text-xs font-bold underline hover:text-white"
            >
              ایجاد پرونده با این مشخصات؟
            </button>}
          </div>
        )}
      </div>
      )}

      {/* ===================== MULTI-RESULT SEARCH TABLE (Section 14.2) ===================== */}
      {canUsePatientSearch && searchResults && searchResults.length > 0 && !activePatient && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#59A7F5]"></span>
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                نتایج جستجو ({toPersianDigits(searchResultsTotal)} پرونده مطابق یافت شد)
              </h3>
            </div>
            <span className="text-xs text-[#85869A]">برای انتخاب صریح، روی دکمه «مشاهده پرونده» کلیک کنید</span>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">شماره پرونده</th>
                  <th className="py-2.5">نام و نام خانوادگی</th>
                  <th className="py-2.5">کد ملی</th>
                  <th className="py-2.5">تلفن همراه</th>
                  <th className="py-2.5">پزشک معالج</th>
                  <th className="py-2.5">آخرین مراجعه</th>
                  {canViewPatientBalances && <th className="py-2.5">مانده حساب</th>}
                  <th className="py-2.5 text-center">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {searchResults.map((p) => (
                  <tr key={p.id} className="hover:bg-[#2B2D39]/60 transition-colors">
                    <td className="py-3 font-bold text-[#59A7F5] tabular-nums">{toPersianDigits(p.fileNumber)}</td>
                    <td className="py-3 font-semibold text-[#F4F3F8]">{p.firstName} {p.lastName}</td>
                    <td className="py-3 tabular-nums text-[#B9B8C8]">{maskNationalId(p.nationalId)}</td>
                    <td className="py-3 tabular-nums text-[#B9B8C8]">{toPersianDigits(p.mobile)}</td>
                    <td className="py-3 text-[#B9B8C8]">{p.primaryDoctorName}</td>
                    <td className="py-3 tabular-nums text-[#85869A]">{toPersianDigits(p.lastVisitJalali)}</td>
                    {canViewPatientBalances && (
                      <td className="py-3 tabular-nums font-bold">
                        {p.balance > 0 ? (
                          <span className="text-[#EF5B6B]">{formatRial(p.balance)} ریال بدهکار</span>
                        ) : p.balance < 0 ? (
                          <span className="text-[#2EC4A6]">{formatRial(Math.abs(p.balance))} ریال بستانکار</span>
                        ) : (
                          <span className="text-[#85869A]">تسویه</span>
                        )}
                      </td>
                    )}
                    <td className="py-3 text-center">
                      {canOpenPatientRecord && (
                        <button
                          onClick={() => {
                            setActivePatient(p);
                            populateForm(p);
                            setActiveTab('summary');
                            setSearchResults(null);
                          }}
                          className="px-3 py-1.5 bg-[#59A7F5] hover:bg-[#4B96E2] text-white rounded-xl text-xs font-semibold cursor-pointer transition-colors shadow-sm"
                        >
                          مشاهده پرونده
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
            <span className="text-[#85869A]">
              {toPersianDigits(searchResults.length)} مورد از {toPersianDigits(searchResultsTotal)} · صفحه {toPersianDigits(searchResultsPage)}
              {searchResultsLoading ? ' · در حال دریافت...' : ''}
            </span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={searchResultsPage <= 1 || searchResultsLoading}
                onClick={() => loadSearchResultsPage(searchResultsPage - 1)}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
              <button type="button" disabled={!searchResultsHasMore || searchResultsLoading}
                onClick={() => loadSearchResultsPage(searchResultsPage + 1)}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== ALL PATIENTS TABLE WITH PAGINATION (Section 14.2) ===================== */}
      {canViewPatientList && showAllPatients && !activePatient && !isCreatingNew && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#30323E]">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#2EC4A6]"></span>
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                فهرست همه پرونده‌های کلینیک ({toPersianDigits(patientDirectoryTotal)} پرونده)
              </h3>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="فیلتر سریع درون جدول..."
                value={tableFilter}
                onChange={(e) => {
                  setTableFilter(e.target.value);
                  setAllPatientsPage(1);
                }}
                className="h-8 bg-[#343644] border border-[#3D4050] rounded-lg px-3 text-xs text-[#F4F3F8] placeholder-[#85869A]"
              />
            </div>
          </div>

          {/* Table */}
          {(() => {
            const pageSize = patientDirectoryPageSize;
            const totalPages = Math.ceil(patientDirectoryTotal / pageSize) || 1;
            const pageWindowStart = Math.max(1, Math.min(allPatientsPage - 2, totalPages - 4));
            const visiblePageNumbers = Array.from(
              { length: Math.min(totalPages, 5) },
              (_, index) => pageWindowStart + index,
            );
            const pageItems = patientDirectoryRows;

            return (
              <div className="space-y-4">
                <div className="overflow-x-auto text-xs">
                  <table className="w-full text-right">
                    <thead>
                      <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                        <th className="py-2.5">شماره پرونده</th>
                        <th className="py-2.5">نام و نام خانوادگی</th>
                        <th className="py-2.5">کد ملی</th>
                        <th className="py-2.5">تلفن همراه</th>
                        <th className="py-2.5">پزشک اصلی</th>
                        <th className="py-2.5">آخرین مراجعه</th>
                        <th className="py-2.5">وضعیت پرونده</th>
                        {canViewPatientBalances && <th className="py-2.5">مانده حساب</th>}
                        <th className="py-2.5 text-center">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#30323E]/50">
                      {patientDirectoryRows.length === 0 && (
                        <tr><td colSpan={8 + (canViewPatientBalances ? 1 : 0)} className="py-6 text-center text-[#85869A]">
                          {patientDirectoryLoading ? 'در حال دریافت پرونده‌ها...' : 'پرونده‌ای مطابق این فیلتر پیدا نشد.'}
                        </td></tr>
                      )}
                      {pageItems.map((p) => (
                        <tr key={p.id} className="hover:bg-[#2B2D39]/60 transition-colors">
                          <td className="py-3 font-bold text-[#59A7F5] tabular-nums">{toPersianDigits(p.fileNumber)}</td>
                          <td className="py-3 font-semibold text-[#F4F3F8]">{p.firstName} {p.lastName}</td>
                          <td className="py-3 tabular-nums text-[#B9B8C8]">{maskNationalId(p.nationalId)}</td>
                          <td className="py-3 tabular-nums text-[#B9B8C8]">{toPersianDigits(p.mobile)}</td>
                          <td className="py-3 text-[#B9B8C8]">{p.primaryDoctorName}</td>
                          <td className="py-3 tabular-nums text-[#85869A]">{toPersianDigits(p.lastVisitJalali)}</td>
                          <td className="py-3">
                            <span className={p.isActive ? 'text-[#2EC4A6]' : 'text-[#85869A]'}>
                              {p.isActive ? 'فعال' : 'غیرفعال'}
                            </span>
                          </td>
                          {canViewPatientBalances && (
                            <td className="py-3 tabular-nums font-bold">
                              {p.balance > 0 ? (
                                <span className="text-[#EF5B6B]">{formatRial(p.balance)} ریال بدهکار</span>
                              ) : p.balance < 0 ? (
                                <span className="text-[#2EC4A6]">{formatRial(Math.abs(p.balance))} ریال بستانکار</span>
                              ) : (
                                <span className="text-[#85869A]">تسویه</span>
                              )}
                            </td>
                          )}
                          <td className="py-3 text-center">
                            {p.isActive ? (
                              canOpenPatientRecord ? (
                                <button
                                  onClick={() => {
                                    setActivePatient(p);
                                    populateForm(p);
                                    setActiveTab('summary');
                                    setShowAllPatients(false);
                                  }}
                                  className="px-3 py-1.5 bg-[#59A7F5] hover:bg-[#4B96E2] text-white rounded-xl text-xs font-semibold cursor-pointer transition-colors shadow-sm"
                                >
                                  مشاهده پرونده
                                </button>
                              ) : null
                            ) : (
                              <span className="text-[#85869A]">پرونده غیرفعال</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Controls */}
                <div className="flex items-center justify-between pt-2 border-t border-[#30323E] text-xs">
                  <span className="text-[#85869A]">
                    صفحه {toPersianDigits(allPatientsPage)} از {toPersianDigits(totalPages)} ({toPersianDigits(patientDirectoryTotal)} پرونده)
                    {patientDirectoryLoading ? ' · در حال دریافت...' : ''}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      disabled={allPatientsPage <= 1}
                      onClick={() => setAllPatientsPage((p) => p - 1)}
                      className="px-3 py-1 bg-[#343644] hover:bg-[#3D4050] disabled:opacity-40 rounded-lg text-[#F4F3F8] cursor-pointer"
                    >
                      قبلی
                    </button>
                    {visiblePageNumbers.map((num) => (
                      <button
                        key={num}
                        onClick={() => setAllPatientsPage(num)}
                        className={`w-7 h-7 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                          allPatientsPage === num ? 'bg-[#59A7F5] text-white' : 'bg-[#343644] text-[#B9B8C8] hover:text-white'
                        }`}
                      >
                        {toPersianDigits(num)}
                      </button>
                    ))}
                    <button
                      disabled={allPatientsPage >= totalPages}
                      onClick={() => setAllPatientsPage((p) => p + 1)}
                      className="px-3 py-1 bg-[#343644] hover:bg-[#3D4050] disabled:opacity-40 rounded-lg text-[#F4F3F8] cursor-pointer"
                    >
                      بعدی
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ===================== EMPTY STATE (Rule 12.1) ===================== */}
      {canUsePatientSearch && !activePatient && !isCreatingNew && !searchResults && !showAllPatients && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-12 text-center text-xs text-[#85869A] space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-[#2B2D39] border border-[#3D4050] mx-auto flex items-center justify-center text-[#59A7F5]">
            <Search size={28} />
          </div>
          <h3 className="text-sm font-bold text-[#F4F3F8]">هیچ پرونده‌ای انتخاب نشده است</h3>
          <p className="max-w-md mx-auto text-[#B9B8C8] leading-relaxed">
            برای مشاهده سوابق، درمان‌ها و تراکنش‌های بیمار، کد ملی، شماره پرونده یا نام را در کادر بالا جستجو کنید یا دکمه «نمایش همه پرونده‌ها» را انتخاب نمایید.
          </p>
        </div>
      )}

      {/* ===================== ACTIVE PATIENT SUMMARY BAR (Rule 12.3) ===================== */}
      {activePatient && canOpenPatientRecord && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#2B2D39] border border-[#3D4050] flex items-center justify-center text-lg font-bold text-[#59A7F5]">
              {activePatient.firstName.charAt(0)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-[#F4F3F8]">
                  {activePatient.firstName} {activePatient.lastName}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-[#2B2D39] text-[#59A7F5] text-[11px] font-semibold border border-[#59A7F5]/30">
                  پرونده موجود — شماره {toPersianDigits(activePatient.fileNumber)}
                </span>
                {!activePatient.isActive && (
                  <span className="px-2 py-0.5 rounded-md bg-[#EF5B6B]/20 text-[#EF5B6B] text-[10px]">
                    غیرفعال شده
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#85869A] mt-1">
                <span>کد ملی: <span className="text-[#F4F3F8] tabular-nums">{maskNationalId(activePatient.nationalId)}</span></span>
                <span>تلفن همراه: <span className="text-[#F4F3F8] tabular-nums">{toPersianDigits(activePatient.mobile)}</span></span>
                <span>پزشک معالج: <span className="text-[#F4F3F8]">{activePatient.primaryDoctorName}</span></span>
                {activePatient.organizationName && <span>سازمان: <span className="text-[#F4F3F8]">{activePatient.organizationName}</span></span>}
                {canViewPatientBalances && (
                  <>
                    <span>مانده حساب: <span className={`font-semibold tabular-nums ${activePatient.balance > 0 ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>
                      {formatRial(activePatient.balance)} ریال
                    </span></span>
                    <span>مانده اقساط: <span className="font-semibold tabular-nums text-[#D2D3DE]">
                      {formatRial(activePatient.installmentBalance || 0)} ریال
                    </span></span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Patient print is restricted independently from patient record visibility. */}
          {canPrintPatientFile && !isCreatingNew && (
            <button type="button" onClick={() => printElement('.patient-file-print-surface')}
              className="no-print px-3.5 py-2 bg-[#2B2D39] hover:bg-[#343644] text-[#B9B8C8] text-xs font-semibold rounded-xl border border-[#3D4050] transition-colors flex items-center gap-1.5 shrink-0">
              <Printer size={13} />
              <span>چاپ پرونده</span>
            </button>
          )}

          {canDeletePatients && activePatient.isActive && !isCreatingNew && (
            <button type="button" onClick={handleArchivePatient}
              className="no-print px-3.5 py-2 bg-[#EF5B6B]/10 hover:bg-[#EF5B6B]/20 text-[#F08A96] text-xs font-semibold rounded-xl border border-[#EF5B6B]/30 transition-colors flex items-center gap-1.5 shrink-0">
              <Trash2 size={13} />
              <span>حذف / بایگانی پرونده</span>
            </button>
          )}

          {/* Change Patient Button (Rule 12.3) */}
          <button
            onClick={handleClearPatientContext}
            className="px-3.5 py-2 bg-[#2B2D39] hover:bg-[#343644] text-[#B9B8C8] hover:text-[#F4F3F8] text-xs font-medium rounded-xl border border-[#3D4050] transition-colors flex items-center gap-1.5 shrink-0"
          >
            <RotateCcw size={13} />
            <span>تغییر پرونده</span>
          </button>
        </div>
      )}

      {/* ===================== PATIENT TABS (If patient loaded) ===================== */}
      {activePatient && canOpenPatientRecord && !isCreatingNew && (
        <div className="print-surface patient-file-print-surface bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
          {/* Tab Navigation */}
          <div className="no-print flex items-center gap-2 border-b border-[#30323E] pb-3 mb-4 text-xs font-medium">
            <button
              onClick={() => setActiveTab('summary')}
              className={`px-4 py-2 rounded-xl transition-colors ${
                activeTab === 'summary' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
              }`}
            >
              خلاصه و وضعیت سلامت
            </button>
            {canViewAppointments && (
            <button
              onClick={() => setActiveTab('appointments')}
              className={`px-4 py-2 rounded-xl transition-colors ${
                activeTab === 'appointments' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
              }`}
            >
              نوبت‌ها ({toPersianDigits(patientApts.length)})
            </button>
            )}
            {canAccessTreatmentRecords && (
            <button
              onClick={() => setActiveTab('treatments')}
              className={`px-4 py-2 rounded-xl transition-colors ${
                activeTab === 'treatments' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
              }`}
            >
              درمان‌ها ({toPersianDigits(patientTreatments.length)})
            </button>
            )}
            {canAccessPaymentRecords && (
            <button
              onClick={() => setActiveTab('payments')}
              className={`px-4 py-2 rounded-xl transition-colors ${
                activeTab === 'payments' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
              }`}
            >
              پرداخت‌ها ({toPersianDigits(patientPayments.length)})
            </button>
            )}
          {(canEditPatients || canEditPatientMedicalHistory) && (
            <button
              onClick={() => { populateForm(activePatient); setFormErrors({}); setActiveTab('edit'); }}
              className={`px-4 py-2 rounded-xl transition-colors ${
                activeTab === 'edit' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
              }`}
            >
              {canEditPatients ? 'ویرایش پرونده' : 'ویرایش سوابق پزشکی'}
            </button>
          )}
          </div>

          {/* TAB 1: SUMMARY */}
          {activeTab === 'summary' && (
            <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {/* Medical Warnings Card */}
              {canAccessPatientMedicalHistory && (
              <div className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-[#F5B544]">
                  <AlertTriangle size={16} />
                  <span>هشدارها و تاریخچه پزشکی بیمار</span>
                </div>
                <div className="space-y-2 text-[#B9B8C8]">
                  <p>حساسیت‌های دارویی: <span className={`font-semibold ${allergyValue ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>{allergyValue || 'بدون حساسیت ثبت شده'}</span></p>
                  <p>بیماری‌های زمینه‌ای: <span className={`font-semibold ${diseaseValue ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>{diseaseValue || 'بدون بیماری زمینه‌ای'}</span></p>
                  <p>داروهای مصرفی: <span className={`font-semibold ${medicationValue ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>{medicationValue || 'ثبت نشده'}</span></p>
                  <p>تحویل عکس رادیولوژی به منشی: <span className={`font-semibold ${activePatient.imagingHandedToReception ? 'text-[#2EC4A6]' : 'text-[#EF5B6B]'}`}>{activePatient.imagingHandedToReception ? 'بله، تحویل شده' : 'خیر، تحویل نشده'}</span></p>
                </div>
              </div>
              )}

              {/* Personal Details Card */}
              <div className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-[#F4F3F8]">
                  <User size={16} className="text-[#59A7F5]" />
                  <span>مشخصات فردی و تماس</span>
                </div>
                <div className="space-y-2 text-[#B9B8C8]">
                  <p>نام پدر: <span className="font-semibold text-[#F4F3F8]">{activePatient.fatherName || '—'}</span></p>
                  <p>شغل: <span className="font-semibold text-[#F4F3F8]">{activePatient.job || '—'}</span></p>
                  <p>تحصیلات: <span className="font-semibold text-[#F4F3F8]">{activePatient.education || '—'}</span></p>
                  <p>وضعیت تأهل: <span className="font-semibold text-[#F4F3F8]">{activePatient.maritalStatus || '—'}</span></p>
                  <p>آدرس: <span className="font-semibold text-[#F4F3F8]">{activePatient.address || '—'}</span></p>
                  <p>تلفن ثابت: <span className="font-semibold text-[#F4F3F8] tabular-nums">{toPersianDigits(activePatient.phone) || '—'}</span></p>
                </div>
              </div>
            </div>
            {canAccessReferralLetters && (
              <section className="print-surface patient-referral-letters-print-surface mt-5 overflow-hidden rounded-2xl border border-[#3D4050] bg-[#242631] shadow-[0_12px_36px_rgba(0,0,0,0.16)]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#3D4050] bg-[#2B2D39] px-4 py-4">
                  {canPrintReferralLetters && <button type="button" onClick={() => printElement('.patient-referral-letters-print-surface')} className="no-print rounded-lg border border-[#3D4050] bg-[#242631] px-3 py-2 text-[11px] font-bold text-[#D2D3DE] hover:bg-[#343644]"><Printer size={13} className="inline ml-1" />چاپ معرفی‌نامه‌ها</button>}
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#9CCBFA]/25 bg-[#59A7F5]/15 text-[#59A7F5]">
                      <Shield size={19} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-[#F4F3F8]">معرفی‌نامه‌های بیمه</h3>
                      <p className="mt-1 text-[11px] text-[#A6A5B5]">درصد فرانشیز برای هر معرفی‌نامه جداگانه ذخیره می‌شود.</p>
                    </div>
                  </div>
                  <span className="rounded-full border border-[#9CCBFA]/25 bg-[#59A7F5]/10 px-3 py-1.5 text-[11px] font-semibold text-[#59A7F5]">
                    {toPersianDigits((activePatient.referralLetters ?? []).length)} معرفی‌نامه
                  </span>
                </div>

                {canCreateReferralLetters && (
                  <div className="no-print border-b border-[#3D4050] p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#9CCBFA]" />
                      <span className="text-xs font-bold text-[#E7E2F3]">ثبت معرفی‌نامه جدید</span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
                      <label className="block text-[11px] font-medium text-[#B9B8C8] md:col-span-2">
                        شرکت بیمه
                        <select value={newReferralInsurerId} onChange={(e) => setNewReferralInsurerId(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-[#41404E] bg-[#2B2C38] px-3 text-xs text-[#F4F3F8] outline-none transition focus:border-[#9CCBFA] focus:ring-2 focus:ring-[#59A7F5]/15">
                          <option value="">انتخاب شرکت بیمه</option>
                          {insurers.filter((insurer) => insurer.isActive).map((insurer) => <option key={insurer.id} value={insurer.id}>{insurer.name}</option>)}
                        </select>
                      </label>
                      <label className="block text-[11px] font-medium text-[#B9B8C8]">
                        شماره معرفی‌نامه
                        <input value={newReferralNumber} onChange={(e) => setNewReferralNumber(e.target.value)} maxLength={80} className="mt-1.5 h-10 w-full rounded-xl border border-[#41404E] bg-[#2B2C38] px-3 text-xs text-[#F4F3F8] outline-none transition focus:border-[#9CCBFA] focus:ring-2 focus:ring-[#59A7F5]/15" placeholder="شماره درج‌شده روی معرفی‌نامه" />
                      </label>
                      <label className="block text-[11px] font-medium text-[#B9B8C8]">
                        تاریخ معرفی‌نامه
                        <input value={newReferralDate} onChange={(e) => setNewReferralDate(e.target.value)} placeholder="۱۴۰۵/۰۱/۰۱" className="mt-1.5 h-10 w-full rounded-xl border border-[#41404E] bg-[#2B2C38] px-3 text-xs tabular-nums text-[#F4F3F8] outline-none transition focus:border-[#9CCBFA] focus:ring-2 focus:ring-[#59A7F5]/15" />
                      </label>
                      <label className="block text-[11px] font-medium text-[#B9B8C8]">
                        درصد فرانشیز
                        <div className="relative mt-1.5">
                          <input type="number" inputMode="decimal" min="0" max="100" step="0.01" required value={newReferralFranchisePercent} onChange={(e) => setNewReferralFranchisePercent(e.target.value)} className="h-10 w-full rounded-xl border border-[#41404E] bg-[#2B2C38] px-3 pl-8 text-xs tabular-nums text-[#F4F3F8] outline-none transition focus:border-[#9CCBFA] focus:ring-2 focus:ring-[#59A7F5]/15" placeholder="مثلاً ۱۰" />
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-[#A6A5B5]">٪</span>
                        </div>
                      </label>
                      <label className="block text-[11px] font-medium text-[#B9B8C8]">
                        سقف تعهد این معرفی‌نامه (ریال)
                        <input type="text" inputMode="numeric" required value={newReferralCapAmount} onChange={(e) => setNewReferralCapAmount(formatCurrencyWithCommas(e.target.value))} className="mt-1.5 h-10 w-full rounded-xl border border-[#41404E] bg-[#2B2C38] px-3 text-xs tabular-nums text-[#F4F3F8] outline-none transition focus:border-[#9CCBFA] focus:ring-2 focus:ring-[#59A7F5]/15" placeholder="مبلغ سقف" />
                      </label>
                      <div className="flex items-end md:col-span-6 md:justify-end">
                        <button type="button" onClick={handleAddReferralLetter} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#59A7F5] px-5 text-xs font-bold text-white shadow-md shadow-[#59A7F5]/15 transition hover:bg-[#4B96E2] md:w-auto">
                          <Save size={14} />
                          ثبت معرفی‌نامه
                        </button>
                      </div>
                    </div>
                    <p className="mt-3 rounded-lg bg-[#2B2D39]/50 px-3 py-2 text-[11px] leading-6 text-[#B9B8C8]">
                      فرانشیز ثبت‌شده در این قسمت مبنای محاسبه خدمات بیمه‌ای خواهد بود. برای ثبت خدمت با فرانشیز صفر، از بخش ثبت درمان اقدام کنید.
                    </p>
                    {referralError && <p className="mt-3 rounded-lg border border-[#EF5B6B]/20 bg-[#EF5B6B]/5 px-3 py-2 text-[11px] text-[#F28B96]">{referralError}</p>}
                  </div>
                )}

                <div className="space-y-2 p-4">
                  {[...(activePatient.referralLetters ?? [])].reverse().map((letter, index) => {
                    const isLatest = index === 0;
                    const franchiseDraft = referralFranchiseDrafts[letter.id] ?? (letter.franchisePercent == null ? '' : String(letter.franchisePercent));
                    const hasUnsavedFranchise = Object.prototype.hasOwnProperty.call(referralFranchiseDrafts, letter.id);
                    const franchiseChanged = hasUnsavedFranchise && franchiseDraft !== (letter.franchisePercent == null ? '' : String(letter.franchisePercent));
                    const capDraft = referralCapDrafts[letter.id] ?? (letter.insuranceCapAmount == null ? '' : String(letter.insuranceCapAmount));
                    const hasUnsavedCap = Object.prototype.hasOwnProperty.call(referralCapDrafts, letter.id);
                    const capDraftAmount = capDraft.trim() ? parseRialInput(capDraft) : undefined;
                    const capChanged = hasUnsavedCap && capDraftAmount !== letter.insuranceCapAmount;
                    return (
                      <div key={letter.id} className={`print-surface patient-referral-letter-print-${index} grid grid-cols-1 gap-3 rounded-xl border p-3.5 transition-colors md:grid-cols-[minmax(0,1fr)_480px] md:items-center ${isLatest ? 'border-[#59A7F5]/35 bg-[#2B2D39]/50' : 'border-[#373845] bg-[#191A23]'}`}>
                        <div className="flex min-w-0 items-start gap-3">
                          <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${isLatest ? 'bg-[#59A7F5]/15 text-[#59A7F5]' : 'bg-[#30313D] text-[#A6A5B5]'}`}>
                            <FileText size={16} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-[#F4F3F8]">{letter.insurerName}</span>
                              {isLatest && <span className="rounded-full border border-[#59A7F5]/25 bg-[#59A7F5]/10 px-2 py-0.5 text-[9px] font-semibold text-[#59A7F5]">فعال برای خدمات جدید</span>}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-[#A6A5B5]">
                              <span>شماره: <strong className="font-semibold text-[#D4D2DE]">{toPersianDigits(letter.number)}</strong></span>
                              <span>تاریخ: <strong className="font-semibold text-[#D4D2DE]">{toPersianDigits(letter.dateJalali)}</strong></span>
                              <span>سقف تعهد: <strong className="font-semibold text-[#D4D2DE]">{letter.insuranceCapAmount != null ? `${formatRial(letter.insuranceCapAmount)} ریال` : 'برای سوابق قدیمی ثبت نشده'}</strong></span>
                            </div>
                            {(canPrintReferralLetters || canDeleteReferralLetters) && (
                              <div className="no-print mt-2 flex flex-wrap gap-2">
                                {canPrintReferralLetters && <button type="button" onClick={() => printElement(`.patient-referral-letter-print-${index}`)} className="rounded-lg border border-[#3D4050] px-2.5 py-1.5 text-[10px] font-semibold text-[#D2D3DE] hover:bg-[#343644]"><Printer size={12} className="inline ml-1" />چاپ</button>}
                                {canDeleteReferralLetters && <button type="button" onClick={() => handleDeleteReferralLetter(letter.id)} className="rounded-lg border border-[#EF7B86]/25 px-2.5 py-1.5 text-[10px] font-semibold text-[#EF8B96] hover:bg-[#3A2930]"><Trash2 size={12} className="inline ml-1" />حذف</button>}
                              </div>
                            )}
                          </div>
                        </div>

                        {canEditReferralLetters && (
                          <div className="no-print flex flex-wrap items-end gap-2 rounded-xl bg-[#171821]/70 p-2.5">
                            <label className="min-w-0 flex-1 text-[10px] font-medium text-[#B9B8C8]">
                              درصد فرانشیز این معرفی‌نامه
                              <div className="relative mt-1">
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  min="0"
                                  max="100"
                                  step="0.01"
                                  value={franchiseDraft}
                                  onChange={(event) => setReferralFranchiseDrafts((previous) => ({ ...previous, [letter.id]: event.target.value }))}
                                  className="h-9 w-full rounded-lg border border-[#41404E] bg-[#2B2C38] px-3 pl-8 text-xs tabular-nums text-[#F4F3F8] outline-none transition focus:border-[#9CCBFA]"
                                />
                                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[10px] text-[#A6A5B5]">٪</span>
                              </div>
                            </label>
                            <label className="min-w-0 flex-1 text-[10px] font-medium text-[#B9B8C8]">
                              سقف تعهد (ریال)
                              <input
                                type="text"
                                inputMode="numeric"
                                value={capDraft}
                                onChange={(e) => setReferralCapDrafts((previous) => ({ ...previous, [letter.id]: formatCurrencyWithCommas(e.target.value) }))}
                                className="mt-1 h-9 w-full rounded-lg border border-[#41404E] bg-[#2B2C38] px-2.5 text-xs tabular-nums text-[#F4F3F8] outline-none transition focus:border-[#9CCBFA]"
                                placeholder="سقف معرفی‌نامه"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={!franchiseChanged && !capChanged}
                              onClick={() => handleSaveReferralFranchise(letter.id)}
                              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#59A7F5]/30 bg-[#59A7F5]/15 px-3 text-[10px] font-bold text-[#D2D3DE] transition hover:bg-[#59A7F5]/25 disabled:cursor-not-allowed disabled:border-[#41404E] disabled:bg-[#292A34] disabled:text-[#777789]"
                            >
                              <Save size={12} />
                              ذخیره
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {(activePatient.referralLetters ?? []).length === 0 && (
                    <div className="rounded-xl border border-dashed border-[#41404E] bg-[#191A23] px-4 py-7 text-center">
                      <Shield size={22} className="mx-auto mb-2 text-[#777789]" />
                      <p className="text-xs font-semibold text-[#C7C5D2]">هنوز معرفی‌نامه‌ای ثبت نشده است</p>
                      <p className="mt-1 text-[10px] text-[#85869A]">اولین معرفی‌نامه بیمه را از فرم بالا ثبت کنید.</p>
                    </div>
                  )}
                </div>
              </section>
            )}
            </div>
          )}

          {/* TAB 2: APPOINTMENTS */}
          {activeTab === 'appointments' && canViewAppointments && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><h3 className="text-sm font-bold text-[#F4F3F8]">برنامه مراجعه بیمار</h3><p className="text-[11px] text-[#85869A] mt-1">نوبت‌های آینده در ابتدای فهرست نمایش داده می‌شوند.</p></div>
                <div className="flex items-center gap-2">
                  {canPrintPatientAppointments && <button type="button" onClick={() => printElement('.patient-appointments-print-surface')} className="no-print rounded-lg border border-[#3D4050] bg-[#2B2D39] px-3 py-2 text-[11px] font-bold text-[#D2D3DE] hover:bg-[#343644]"><Printer size={13} className="inline ml-1" />چاپ نوبت‌ها</button>}
                  <span className="px-3 py-1.5 rounded-lg bg-[#2B2D39] border border-[#3D4050] text-[#59A7F5] text-xs">{patientAppointmentLoading ? 'در حال دریافت...' : toPersianDigits(patientAppointmentTotal)} نوبت ثبت‌شده</span>
                </div>
              </div>
              <div className="print-surface patient-appointments-print-surface overflow-x-auto"><table className="w-full text-right text-xs">
                <thead><tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2">تاریخ</th><th className="py-2">ساعت</th><th className="py-2">پزشک</th><th className="py-2">علت مراجعه</th><th className="py-2">پیگیری</th><th className="py-2">وضعیت</th>
                </tr></thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {[...patientApts].sort((a, b) => {
                    const dateA = a.dateJalali.replace(/[۰-۹]/g, (digit: string) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit).toString());
                    const dateB = b.dateJalali.replace(/[۰-۹]/g, (digit: string) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit).toString());
                    return dateA.localeCompare(dateB) || a.time.localeCompare(b.time);
                  }).map((a) => {
                    const statusLabels: Record<string, string> = { registered: 'ثبت شده', waiting: 'در انتظار', visiting: 'در حال مراجعه', done: 'انجام شد', cancelled: 'لغو شده' };
                    const statusColors: Record<string, string> = { registered: 'text-[#F5B544]', waiting: 'text-[#85869A]', visiting: 'text-[#59A7F5]', done: 'text-[#2EC4A6]', cancelled: 'text-[#EF5B6B]' };
                    return <tr key={a.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 font-medium tabular-nums">{toPersianDigits(a.dateJalali)}</td><td className="py-2.5 tabular-nums">{toPersianDigits(a.time)}</td><td className="py-2.5 text-[#B9B8C8]">{a.doctorName}</td>
                      <td className="py-2.5 text-[#F4F3F8]">{a.reason || '—'}</td><td className="py-2.5 text-[#B9B8C8]">{a.followUp || '—'}</td><td className={`py-2.5 font-medium ${statusColors[a.status] || 'text-[#B9B8C8]'}`}>{statusLabels[a.status] || a.status}</td>
                    </tr>;
                  })}
                  {patientApts.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-[#85869A]">{patientAppointmentLoading ? 'در حال دریافت نوبت‌ها...' : 'نوبتی برای این پرونده ثبت نشده است.'}</td></tr>}
                </tbody>
              </table></div>
              <div className="no-print flex items-center justify-between gap-2 text-[11px] text-[#85869A]">
                <span>صفحه {toPersianDigits(patientAppointmentPage)} از {toPersianDigits(Math.max(1, Math.ceil(patientAppointmentTotal / patientAppointmentPageSize)))}</span>
                <div className="flex gap-2">
                  <button type="button" disabled={patientAppointmentPage <= 1 || patientAppointmentLoading} onClick={() => setPatientAppointmentPage(page => Math.max(1, page - 1))} className="rounded-lg border border-[#3D4050] px-3 py-1.5 disabled:opacity-40">قبلی</button>
                  <button type="button" disabled={!patientAppointmentHasMore || patientAppointmentLoading} onClick={() => setPatientAppointmentPage(page => page + 1)} className="rounded-lg border border-[#3D4050] px-3 py-1.5 disabled:opacity-40">بعدی</button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: TREATMENTS */}
          {activeTab === 'treatments' && canAccessTreatmentRecords && (
            <div className="space-y-3">
              <div className="no-print flex justify-end">
                {canPrintPatientTreatments && <button type="button" onClick={() => printElement('.patient-treatment-history-print-surface')} className="rounded-lg border border-[#3D4050] bg-[#2B2D39] px-3 py-2 text-[11px] font-bold text-[#D2D3DE] hover:bg-[#343644] flex items-center gap-1.5">
                  <Printer size={13} /> چاپ همین صفحه از سوابق درمان
                </button>}
              </div>
              <div className="print-surface patient-treatment-history-print-surface overflow-x-auto" aria-busy={patientActivityLoading}>
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2">تاریخ</th>
                    <th className="py-2">شرح خدمت</th>
                    <th className="py-2">شماره دندان</th>
                    <th className="py-2">پزشک</th>
                    {canViewInsurance && (
                      <>
                        <th className="py-2">نوع خدمت</th>
                        <th className="py-2">شرکت بیمه</th>
                      </>
                    )}
                    {canViewFinance && <th className="py-2">مبلغ خدمت واقعی</th>}
                    {canViewFinance && <th className="py-2">سهم خالص بیمه</th>}
                    {canViewFinance && <th className="py-2">پرداختی بیمار</th>}
                    {canViewFinance && <th className="py-2">مبنای سند بیمه</th>}
                    {(canEditTreatmentRecord || canDeleteTreatments) && <th className="py-2">عملیات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {patientTreatments.map((t) => {
                    const isInsuranceService = Boolean(t.insurerId || t.insuranceShare > 0 || (t.insuranceName && t.insuranceName !== 'آزاد'));
                    const isProtectedTreatment = isInsuranceService || Boolean(t.isFreeByZeroFranchise || t.isInsuranceOnly || t.insuranceClaimBaseAmount);
                    const serviceRoleLabel = t.isInsuranceOnly ? 'خدمت بیمه‌ای خاص (بدون سهم بیمار)' : isInsuranceService ? 'خدمت واقعی بیمه‌ای' : 'خدمت واقعی آزاد';
                    return (
                    <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 font-medium tabular-nums">{toPersianDigits(t.dateJalali)}</td>
                      <td className="py-2.5 font-semibold text-[#F4F3F8]">
                        <span>{t.serviceName}</span>
                        {canViewFinance && (t.referralCapExcessToPatient || 0) > 0 && (
                          <ReferralCapBreakdown compact
                            capAmount={t.referralInsuranceCapAmount || 0}
                            usedBefore={t.referralInsuranceUsedBefore || 0}
                            remainingBefore={t.referralInsuranceRemainingBefore || 0}
                            insuranceShareBeforeCap={t.insuranceShareBeforeCap || 0}
                            insuranceShare={t.insuranceShare || 0}
                            excessToPatient={t.referralCapExcessToPatient || 0}
                            patientShareBeforeCap={Math.max(0, (t.patientShare || 0) - (t.referralCapExcessToPatient || 0))}
                            patientShare={t.patientShare || 0}
                            discount={t.discount || 0}
                            netPayable={t.netPayable || 0}
                          />
                        )}
                      </td>
                      <td className="py-2.5 text-[#59A7F5] font-bold tabular-nums"><ToothNumberDisplay toothNumber={t.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} /></td>
                      <td className="py-2.5 text-[#B9B8C8]">{t.doctorName}</td>
                      {canViewInsurance && (
                        <>
                          <td className="py-2.5">{serviceRoleLabel}</td>
                          <td className="py-2.5">{isInsuranceService ? (t.insuranceName || '—') : '—'}</td>
                        </>
                      )}
                      {canViewFinance && <td className="py-2.5 tabular-nums">{t.serviceRole === 'insurance_claim' ? '—' : `${formatRial(t.grossAmount)} ریال`}</td>}
                      {canViewFinance && <td className="py-2.5 text-[#59A7F5] tabular-nums">{t.serviceRole === 'insurance_claim' ? '—' : `${formatRial(t.insuranceShare)} ریال`}</td>}
                      {canViewFinance && <td className="py-2.5 text-[#2EC4A6] font-bold tabular-nums">{t.serviceRole === 'insurance_claim' ? '—' : `${formatRial(t.netPayable)} ریال`}</td>}
                      {canViewFinance && <td className="py-2.5 text-[#B9B8C8] font-semibold tabular-nums">{t.serviceRole === 'insurance_claim' ? `${formatRial(t.insuranceClaimBaseAmount ?? 0)} ریال` : '—'}</td>}
                      {(canEditTreatmentRecord || canDeleteTreatments) && <td className="py-2.5"><div className="flex items-center gap-2">{canEditTreatmentRecord && <button type="button" onClick={() => beginEditTreatment(t)} className="rounded-lg p-1.5 text-[#59A7F5] hover:bg-[#343644]" title="ویرایش درمان"><Pencil size={14} /></button>}{canDeleteTreatments && (!isProtectedTreatment || currentUser?.role === 'manager') && t.serviceRole !== 'insurance_claim' && <button type="button" onClick={() => handleDeleteTreatment(t)} className="rounded-lg p-1.5 text-[#EF7B86] hover:bg-[#3A2930]" title="حذف درمان"><Trash2 size={14} /></button>}</div></td>}
                    </tr>
                    );
                  })}
                  {patientTreatments.length === 0 && (
                    <tr>
                      <td colSpan={4 + (canViewInsurance ? 2 : 0) + (canViewFinance ? 4 : 0) + ((canEditTreatments || canDeleteTreatments) ? 1 : 0)} className="py-6 text-center text-[#85869A]">
                        {patientTreatmentLoading ? 'در حال دریافت سوابق درمان...' : 'درمانی برای این پرونده ثبت نشده است.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
                <span className="text-[#85869A]">
                  {toPersianDigits(patientTreatmentRows.length)} مورد از {toPersianDigits(patientTreatmentTotal)} درمان · صفحه {toPersianDigits(patientTreatmentPage)}
                </span>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={patientTreatmentPage <= 1 || patientTreatmentLoading}
                    onClick={() => setPatientTreatmentPage(page => Math.max(1, page - 1))}
                    className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">صفحه قبل</button>
                  <button type="button" disabled={!patientTreatmentHasMore || patientTreatmentLoading}
                    onClick={() => setPatientTreatmentPage(page => page + 1)}
                    className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">
                    {patientTreatmentLoading ? 'در حال دریافت...' : 'صفحه بعد'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: PAYMENTS */}
          {activeTab === 'payments' && canAccessPaymentRecords && (
            <div className="space-y-3">
              {canPrintPatientPayments && <div className="no-print flex justify-end"><button type="button" onClick={() => printElement('.patient-payment-history-print-surface')} className="rounded-lg border border-[#3D4050] bg-[#2B2D39] px-3 py-2 text-[11px] font-bold text-[#D2D3DE] hover:bg-[#343644]"><Printer size={13} className="inline ml-1" />چاپ همین صفحه از سوابق پرداخت</button></div>}
              <div className="print-surface patient-payment-history-print-surface overflow-x-auto" aria-busy={patientActivityLoading}>
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2">شماره رسید</th>
                    <th className="py-2">تاریخ و ساعت</th>
                    <th className="py-2">مبلغ پرداختی</th>
                    <th className="py-2">روش پرداخت</th>
                    <th className="py-2">شماره پیگیری</th>
                    <th className="py-2">ثبت کننده</th>
                    {(canEditPayments || canDeletePayments) && <th className="py-2">عملیات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {patientPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 font-medium text-[#59A7F5] tabular-nums">{toPersianDigits(p.receiptNumber)}</td>
                      <td className="py-2.5 tabular-nums">{toPersianDigits(p.dateJalali)} - {toPersianDigits(p.time)}</td>
                      <td className="py-2.5 text-[#2EC4A6] font-bold tabular-nums">{formatRial(p.netAmount)} ریال</td>
                      <td className="py-2.5 text-[#B9B8C8]">{p.paymentMethod}</td>
                      <td className="py-2.5 font-mono text-[#85869A]">{p.trackingNumber || '—'}</td>
                      <td className="py-2.5 text-[#F4F3F8]">{p.createdBy}</td>
                      {(canEditPayments || canDeletePayments) && <td className="py-2.5 text-center">{(() => {
                        const note = typeof p.notes === 'string' ? p.notes : '';
                        const isInstallment = p.installmentPaymentKind === 'installment' && note.includes('پرداخت قسط') && Boolean(p.installmentPlanId) && Boolean(p.installmentId);
                        const isLinked = p.installmentPaymentKind !== undefined || Boolean(p.installmentPlanId) || Boolean(p.installmentId) || note.includes('پرداخت قسط') || note.includes('پیش‌پرداخت طرح اقساط');
                        if (isInstallment) return canDeletePayments
                          ? <button type="button" onClick={() => handleVoidPatientPayment(p)} className="rounded-lg p-1.5 text-[#EF8B96] hover:bg-[#4A2932]" title="حذف رسید قسط"><Trash2 size={14} /></button>
                          : <span className="text-[10px] text-[#85869A]">رسید قسط</span>;
                        if (isLinked) return <span className="text-[10px] text-[#85869A]">پیش‌پرداخت / رسید محدود</span>;
                        return <div className="inline-flex items-center gap-1">{canEditPayments && <button type="button" onClick={() => beginEditPatientPayment(p)} className="rounded-lg p-1.5 text-[#59A7F5] hover:bg-[#343644]" title="ویرایش رسید"><Pencil size={14} /></button>}{canDeletePayments && <button type="button" onClick={() => handleVoidPatientPayment(p)} className="rounded-lg p-1.5 text-[#EF8B96] hover:bg-[#4A2932]" title="حذف رسید پرداخت"><Trash2 size={14} /></button>}</div>;
                      })()}</td>}
                    </tr>
                  ))}
                  {patientPayments.length === 0 && (
                    <tr>
                      <td colSpan={6 + ((canEditPayments || canDeletePayments) ? 1 : 0)} className="py-6 text-center text-[#85869A]">
                        {patientPaymentLoading ? 'در حال دریافت سوابق پرداخت...' : 'پرداختی برای این پرونده ثبت نشده است.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
                <span className="text-[#85869A]">
                  {toPersianDigits(patientPaymentRows.length)} مورد از {toPersianDigits(patientPaymentTotal)} پرداخت · صفحه {toPersianDigits(patientPaymentPage)}
                </span>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={patientPaymentPage <= 1 || patientPaymentLoading}
                    onClick={() => setPatientPaymentPage(page => Math.max(1, page - 1))}
                    className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">صفحه قبل</button>
                  <button type="button" disabled={!patientPaymentHasMore || patientPaymentLoading}
                    onClick={() => setPatientPaymentPage(page => page + 1)}
                    className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">
                    {patientPaymentLoading ? 'در حال دریافت...' : 'صفحه بعد'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: EDIT FORM (Falls through to Form below when editing) */}
        </div>
      )}

      {editingPatientPayment && (
        <div className="fixed inset-0 z-[96] flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={savePatientPaymentEdit} dir="rtl" className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-[#3D4050] bg-[#242631] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#30323E] pb-3"><div><h3 className="text-sm font-bold text-[#F4F3F8]">ویرایش رسید شماره {toPersianDigits(editingPatientPayment.receiptNumber)}</h3><p className="mt-1 text-[11px] text-[#85869A]">{editingPatientPayment.patientName} · تخفیف ثابت: {formatRial(editingPatientPayment.discount)} ریال</p></div><button type="button" onClick={() => setEditingPatientPayment(null)} className="rounded-lg p-2 text-[#B9B8C8] hover:bg-[#343644]" aria-label="بستن">×</button></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs text-[#B9B8C8]">مبلغ خالص (ریال)<input required inputMode="numeric" value={patientPaymentEditForm.netAmount} onChange={e => setPatientPaymentEditForm(v => ({ ...v, netAmount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">مبلغ نقدی (ریال)<input required inputMode="numeric" value={patientPaymentEditForm.cashAmount} onChange={e => setPatientPaymentEditForm(v => ({ ...v, cashAmount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">مبلغ کارتخوان (ریال)<input required inputMode="numeric" value={patientPaymentEditForm.cardAmount} onChange={e => setPatientPaymentEditForm(v => ({ ...v, cardAmount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">روش پرداخت<input required value={patientPaymentEditForm.paymentMethod} onChange={e => setPatientPaymentEditForm(v => ({ ...v, paymentMethod: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">شماره پیگیری<input value={patientPaymentEditForm.trackingNumber} onChange={e => setPatientPaymentEditForm(v => ({ ...v, trackingNumber: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">تاریخ شمسی<input required value={patientPaymentEditForm.dateJalali} onChange={e => setPatientPaymentEditForm(v => ({ ...v, dateJalali: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">ساعت<input required value={patientPaymentEditForm.time} onChange={e => setPatientPaymentEditForm(v => ({ ...v, time: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
            </div>
            <label className="block text-xs text-[#B9B8C8]">توضیحات<textarea rows={2} maxLength={500} value={patientPaymentEditForm.notes} onChange={e => setPatientPaymentEditForm(v => ({ ...v, notes: e.target.value }))} className="mt-1 w-full rounded-lg border border-[#3D4050] bg-[#343644] p-3 text-sm text-[#F4F3F8]" /></label>
            <div className="flex justify-end gap-2 border-t border-[#30323E] pt-3"><button type="button" onClick={() => setEditingPatientPayment(null)} className="h-10 rounded-lg border border-[#3D4050] px-4 text-xs text-[#B9B8C8]">انصراف</button><button type="submit" className="h-10 rounded-lg bg-[#59A7F5] px-5 text-xs font-bold text-white">ذخیره اصلاحات رسید</button></div>
          </form>
        </div>
      )}
      {editingTreatment && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={saveTreatmentEdit} dir="rtl" className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-[#3D4050] bg-[#242631] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#30323E] pb-3"><div><h3 className="text-sm font-bold text-[#F4F3F8]">ویرایش درمان ثبت‌شده</h3><p className="mt-1 text-[11px] text-[#85869A]">پرونده {toPersianDigits(editingTreatment.fileNumber)} · ثبت‌کننده: {editingTreatment.createdBy}</p></div><button type="button" onClick={() => setEditingTreatment(null)} className="rounded-lg p-2 text-[#B9B8C8] hover:bg-[#343644]" aria-label="بستن">×</button></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs text-[#B9B8C8]">شرح خدمت<input required maxLength={200} value={treatmentEditForm.serviceName} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, serviceName: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">کد خدمت<input required maxLength={80} value={treatmentEditForm.serviceCode} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, serviceCode: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">شماره دندان<input required inputMode="numeric" value={treatmentEditForm.toothNumber} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, toothNumber: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">تاریخ شمسی<input required value={treatmentEditForm.dateJalali} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, dateJalali: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">ساعت<input required value={treatmentEditForm.time} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, time: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label>
              <label className="text-xs text-[#B9B8C8]">پزشک<select required value={treatmentEditForm.doctorId} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, doctorId: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]">{staffList.filter(member => member.role === 'doctor' && member.status === 'active').map(member => <option key={member.id} value={member.id}>{member.fullName}</option>)}</select></label>
              <label className="text-xs text-[#B9B8C8]">دستیار<select value={treatmentEditForm.assistantId} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, assistantId: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]"><option value="">بدون دستیار</option>{staffList.filter(member => member.role === 'assistant' && member.status === 'active').map(member => <option key={member.id} value={member.id}>{member.fullName}</option>)}</select></label>
              {canEditTreatmentFinancials && !editingTreatment.insurerId && !editingTreatment.isFreeByZeroFranchise && !editingTreatment.isInsuranceOnly && !editingTreatment.insuranceClaimBaseAmount && <><label className="text-xs text-[#B9B8C8]">مبلغ خدمت (ریال)<input required inputMode="numeric" value={treatmentEditForm.grossAmount} onChange={e => setTreatmentEditForm(v => ({ ...v, grossAmount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label><label className="text-xs text-[#B9B8C8]">تخفیف (ریال)<input required inputMode="numeric" value={treatmentEditForm.discount} onChange={e => setTreatmentEditForm(v => ({ ...v, discount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label><label className="text-xs text-[#B9B8C8] sm:col-span-2">دلیل تخفیف<input maxLength={500} value={treatmentEditForm.discountReason} onChange={e => setTreatmentEditForm(v => ({ ...v, discountReason: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" /></label></>}
            </div>
            {currentUser?.role !== 'receptionist' && hasPermission(currentUser, 'view_hidden_treatments') && hasPermission(currentUser, 'manage_hidden_treatments') && <label className="flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-[#F4F3F8]"><input type="checkbox" checked={treatmentEditForm.isHiddenFromReception} onChange={e => setTreatmentEditForm(v => ({ ...v, isHiddenFromReception: e.target.checked }))} className="h-4 w-4 accent-amber-500" /> مخفی از پذیرش</label>}
            {currentUser?.role !== 'receptionist' && hasPermission(currentUser, 'view_insurance_only_treatments') && hasPermission(currentUser, 'edit_insurance_only_treatments') && editingTreatment.insurerId && editingTreatment.referralLetterId && editingTreatment.insuranceClaimServiceName && editingTreatment.insuranceClaimServiceCode && !editingTreatment.isFreeByZeroFranchise && <label className="flex items-center gap-2 rounded-lg border border-sky-500/25 bg-sky-500/5 p-3 text-xs text-[#F4F3F8]"><input type="checkbox" checked={treatmentEditForm.isInsuranceOnly} onChange={e => setTreatmentEditForm(v => ({ ...v, isInsuranceOnly: e.target.checked }))} className="h-4 w-4 accent-sky-500" /> فقط خدمت بیمه‌ای (بدون دریافت از بیمار)</label>}
            <label className="block text-xs text-[#B9B8C8]">یادداشت<textarea rows={3} maxLength={1000} value={treatmentEditForm.notes} disabled={!canEditTreatments} onChange={e => setTreatmentEditForm(v => ({ ...v, notes: e.target.value }))} className="mt-1 w-full rounded-lg border border-[#3D4050] bg-[#343644] p-3 text-sm text-[#F4F3F8]" /></label>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 border-t border-[#30323E] pt-3"><button type="button" onClick={() => setEditingTreatment(null)} className="h-10 rounded-lg border border-[#3D4050] px-4 text-xs text-[#B9B8C8]">انصراف</button><button type="submit" className="h-10 rounded-lg bg-[#59A7F5] px-5 text-xs font-bold text-white">ذخیره تغییرات درمان</button></div>
          </form>
        </div>
      )}
      {/* ===================== PATIENT CREATE / EDIT FORM (Sections 4.3 & 12.1) ===================== */}
      {(isCreatingNew ? canCreatePatients : activeTab === 'edit' && canEditPatients) && (
        <form onSubmit={handleSavePatient} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 shadow-sm space-y-6">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">
              {isCreatingNew ? 'تشکیل پرونده جدید' : `ویرایش پرونده شماره ${toPersianDigits(activePatient?.fileNumber)}`}
            </h3>
            <span className="text-xs text-[#85869A]">
              فیلدهای ستاره‌دار (*) الزامی هستند
            </span>
          </div>

          {/* Section 1: Identity */}
          <div>
            <h4 className="text-xs font-bold text-[#59A7F5] mb-3">۱. مشخصات هویتی</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">کد ملی (یکتا) *</label>
                <input
                  type="text"
                  maxLength={10}
                  value={activePatient && !canViewFullNationalId
                    ? toPersianDigits(maskIranianNationalId(formData.nationalId))
                    : formData.nationalId}
                  onChange={(e) => setFormData({ ...formData, nationalId: e.target.value })}
                  disabled={Boolean(activePatient) && !canViewFullNationalId}
                  placeholder="۱۰ رقم بدون خط تیره"
                  className={`w-full h-10 bg-[#343644] border rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-60 disabled:cursor-not-allowed ${
                    formErrors.nationalId ? 'border-[#EF5B6B]' : 'border-[#3D4050]'
                  }`}
                  dir="ltr"
                />
                {formErrors.nationalId && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.nationalId}</p>}
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نام *</label>
                <input
                  type="text"
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                  placeholder="نام بیمار"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
                {formErrors.firstName && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.firstName}</p>}
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نام خانوادگی *</label>
                <input
                  type="text"
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                  placeholder="نام خانوادگی"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
                {formErrors.lastName && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.lastName}</p>}
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نام پدر</label>
                <input
                  type="text"
                  value={formData.fatherName}
                  onChange={(e) => setFormData({ ...formData, fatherName: e.target.value })}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تاریخ تولد شمسی *</label>
                <input
                  type="text"
                  value={formData.birthDateJalali}
                  onChange={(e) => setFormData({ ...formData, birthDateJalali: e.target.value })}
                  placeholder="مثال: ۱۳۶۸/۰۴/۱۵"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                />
                {formErrors.birthDateJalali && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.birthDateJalali}</p>}
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">جنسیت *</label>
                <select
                  value={formData.gender}
                  onChange={(e) => setFormData({ ...formData, gender: e.target.value as any })}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                >
                  <option value="">-- انتخاب جنسیت --</option>
                  <option value="مرد">مرد</option>
                  <option value="زن">زن</option>
                </select>
                {formErrors.gender && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.gender}</p>}
              </div>
            </div>
          </div>

          {/* Section 2: Contact */}
          <div>
            <h4 className="text-xs font-bold text-[#59A7F5] mb-3">۲. اطلاعات تماس</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تلفن همراه *</label>
                <input
                  type="text"
                  value={formData.mobile}
                  onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                  placeholder="۰۹۱۲۰۰۰۰۰۰۰"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  dir="ltr"
                />
                {formErrors.mobile && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.mobile}</p>}
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تلفن ثابت *</label>
                <input
                  type="text"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  placeholder="۰۲۱۰۰۰۰۰۰۰۰"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  dir="ltr"
                  required
                />
                {formErrors.phone && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.phone}</p>}
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">آدرس محل سکونت *</label>
                <input
                  type="text"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  placeholder="شهر، خیابان، پلاک"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                />
                {formErrors.address && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.address}</p>}
              </div>
            </div>
          </div>

          {/* Organization hierarchy */}
          <div>
            <h4 className="text-xs font-bold text-[#59A7F5] mb-3">سازمان</h4>
            <div className="grid grid-cols-1 gap-4 text-xs">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">سازمان بالادستی</label>
                <input type="text" list="clinic-organization-suggestions" value={formData.organizationName} onChange={(e) => setFormData({ ...formData, organizationName: e.target.value })} placeholder="مثلاً: وزارت آموزش و پرورش" className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" />
                <datalist id="clinic-organization-suggestions">
                  {organizationSuggestions.map((organization) => <option key={organization} value={organization} />)}
                </datalist>
              </div>
            </div>
          </div>

          {/* Section 3: Configurable Profile (Dropdowns starting blank - Rule 13.1) */}
          <div>
            <h4 className="text-xs font-bold text-[#59A7F5] mb-3">۳. مشخصات تکمیلی و آشنایی</h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">شغل</label>
                <select
                  value={formData.job}
                  onChange={(e) => setFormData({ ...formData, job: e.target.value })}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="">-- انتخاب شغل --</option>
                  {jobOptions.map((opt) => (
                    <option key={opt.id} value={opt.label}>{opt.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تحصیلات</label>
                <select
                  value={formData.education}
                  onChange={(e) => setFormData({ ...formData, education: e.target.value })}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="">-- انتخاب تحصیلات --</option>
                  {educationOptions.map((opt) => (
                    <option key={opt.id} value={opt.label}>{opt.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">وضعیت تأهل</label>
                <select
                  value={formData.maritalStatus}
                  onChange={(e) => setFormData({ ...formData, maritalStatus: e.target.value })}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="">-- انتخاب وضعیت --</option>
                  {maritalOptions.map((opt) => (
                    <option key={opt.id} value={opt.label}>{opt.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نحوه آشنایی</label>
                <select
                  value={formData.acquaintance}
                  onChange={(e) => setFormData({ ...formData, acquaintance: e.target.value })}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="">-- انتخاب نحوه آشنایی --</option>
                  {acquaintanceOptions.map((opt) => (
                    <option key={opt.id} value={opt.label}>{opt.label}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Section 4: Doctor & Insurance */}
          <div>
            <h4 className="text-xs font-bold text-[#59A7F5] mb-3">۴. پزشک معالج و پوشش بیمه‌ای</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">پزشک معالج اصلی *</label>
                <select
                  value={formData.primaryDoctorId}
                  onChange={(e) => setFormData({ ...formData, primaryDoctorId: e.target.value })}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="">-- انتخاب پزشک معالج --</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>{d.fullName}</option>
                  ))}
                </select>
                {formErrors.primaryDoctorId && <p className="text-[11px] text-[#EF5B6B] mt-1">{formErrors.primaryDoctorId}</p>}
              </div>

            </div>
          </div>

          {/* Section 5: Medical History */}
          {canAccessPatientMedicalHistory && (
          <div>
            <h4 className="text-xs font-bold text-[#59A7F5] mb-3">۵. سوابق پزشکی و حساسیت‌ها</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">حساسیت دارویی (پنی‌سیلین و...)</label>
                <input
                  type="text"
                  value={formData.drugAllergies}
                  disabled={!canEditPatientMedicalHistory}
                  onChange={(e) => setFormData({ ...formData, drugAllergies: e.target.value })}
                  placeholder="مثلاً: پنی‌سیلین، آسپرین"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">بیماری‌های زمینه‌ای (دیابت، قلب و...)</label>
                <input
                  type="text"
                  value={formData.chronicDiseases}
                  disabled={!canEditPatientMedicalHistory}
                  onChange={(e) => setFormData({ ...formData, chronicDiseases: e.target.value })}
                  placeholder="مثلاً: فشار خون، دیابت"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">داروهای مصرفی فعلی</label>
                <input
                  type="text"
                  value={formData.currentMedications}
                  disabled={!canEditPatientMedicalHistory}
                  onChange={(e) => setFormData({ ...formData, currentMedications: e.target.value })}
                  placeholder="مثلاً: متفورمین، وارفارین"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>
            </div>

            <div className="mt-3 flex items-center gap-2">
              <input
                type="checkbox"
                id="imagingCheck"
                checked={formData.imagingHandedToReception}
                disabled={!canEditPatientMedicalHistory}
                onChange={(e) => setFormData({ ...formData, imagingHandedToReception: e.target.checked })}
                className="w-4 h-4 rounded text-[#59A7F5] focus:ring-0"
              />
              <label htmlFor="imagingCheck" className="text-xs text-[#F4F3F8] cursor-pointer">
                تصویربرداری / عکس رادیوگرافی فیزیکی توسط بیمار به منشی مطب تحویل داده شد
              </label>
            </div>
          </div>
          )}

          {/* Sticky Bottom Actions */}
          <div className="pt-4 border-t border-[#30323E] flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                if (isCreatingNew) setIsCreatingNew(false);
                else setActiveTab('summary');
              }}
              className="h-11 px-5 rounded-xl bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] hover:text-[#F4F3F8] text-xs font-semibold"
            >
              انصراف
            </button>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="h-11 px-6 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] active:bg-[#367DC3] text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-[#59A7F5]/20 cursor-pointer"
              >
                <Save size={15} />
                <span>{isCreatingNew ? 'ثبت پرونده بیمار' : 'ذخیره تغییرات'}</span>
              </button>
            </div>
          </div>
        </form>
      )}
      {!isCreatingNew && activeTab === 'edit' && !canEditPatients &&
        canEditPatientMedicalHistory && activePatient && (
        <form onSubmit={handleSavePatient} dir="rtl" className="rounded-2xl border border-[#3D4050] bg-[#242631] p-6 shadow-sm space-y-5">
          <div className="border-b border-[#30323E] pb-3">
            <h3 className="text-sm font-bold text-[#F4F3F8]">ویرایش سوابق پزشکی بیمار</h3>
            <p className="mt-1 text-[11px] text-[#85869A]">
              {activePatient.firstName} {activePatient.lastName} · پرونده {toPersianDigits(activePatient.fileNumber)}
            </p>
            <p className="mt-1 text-[11px] text-[#85869A]">این حساب فقط مجاز به ویرایش سوابق پزشکی است؛ اطلاعات هویتی و مالی تغییر نمی‌کنند.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label className="block text-[#B9B8C8] font-medium">
              حساسیت دارویی
              <input
                type="text"
                value={formData.drugAllergies}
                onChange={(event) => setFormData(previous => ({ ...previous, drugAllergies: event.target.value }))}
                placeholder="مثلاً: پنی‌سیلین، آسپرین"
                className="mt-1 w-full h-10 rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-xs text-[#F4F3F8]"
              />
            </label>
            <label className="block text-[#B9B8C8] font-medium">
              بیماری‌های زمینه‌ای
              <input
                type="text"
                value={formData.chronicDiseases}
                onChange={(event) => setFormData(previous => ({ ...previous, chronicDiseases: event.target.value }))}
                placeholder="مثلاً: فشار خون، دیابت"
                className="mt-1 w-full h-10 rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-xs text-[#F4F3F8]"
              />
            </label>
            <label className="block text-[#B9B8C8] font-medium">
              داروهای مصرفی فعلی
              <input
                type="text"
                value={formData.currentMedications}
                onChange={(event) => setFormData(previous => ({ ...previous, currentMedications: event.target.value }))}
                placeholder="مثلاً: متفورمین، وارفارین"
                className="mt-1 w-full h-10 rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-xs text-[#F4F3F8]"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#F4F3F8]">
            <input
              type="checkbox"
              checked={formData.imagingHandedToReception}
              onChange={(event) => setFormData(previous => ({ ...previous, imagingHandedToReception: event.target.checked }))}
              className="h-4 w-4 rounded accent-[#59A7F5]"
            />
            تصویربرداری / عکس رادیوگرافی فیزیکی توسط بیمار به منشی مطب تحویل داده شد
          </label>
          {formErrors.medicalHistory && <p className="text-[11px] text-[#EF5B6B]">{formErrors.medicalHistory}</p>}
          <div className="flex justify-end gap-2 border-t border-[#30323E] pt-4">
            <button type="button" onClick={() => setActiveTab('summary')} className="h-10 rounded-xl bg-[#343644] px-4 text-xs text-[#B9B8C8]">انصراف</button>
            <button type="submit" className="h-10 rounded-xl bg-[#59A7F5] px-5 text-xs font-bold text-white">ذخیره سوابق پزشکی</button>
          </div>
        </form>
      )}
    </div>
  );
};
