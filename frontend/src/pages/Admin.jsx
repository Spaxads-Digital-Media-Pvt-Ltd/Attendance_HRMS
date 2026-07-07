import { useState } from 'react';
import TodayTab from '../components/TodayTab.jsx';
import EmployeesTab from '../components/EmployeesTab.jsx';
import ConfigTab from '../components/ConfigTab.jsx';
import RecordsTab from '../components/RecordsTab.jsx';
import TestApiTab from '../components/TestApiTab.jsx';
import AdminTrainingTab from '../components/training/AdminTrainingTab.jsx';

const TABS = [
  { id: 'today', label: "Today's Status" },
  { id: 'employees', label: 'Employees' },
  { id: 'records', label: 'Attendance Records' },
  { id: 'training', label: 'Training Videos' },
  { id: 'config', label: 'Settings' },
  { id: 'test', label: 'Test API' },
];

export default function Admin() {
  const [tab, setTab] = useState('today');

  return (
    <div className="admin">
      <h1>Admin Panel</h1>
      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`tab ${tab === t.id ? 'tab-active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'today' && <TodayTab />}
      {tab === 'employees' && <EmployeesTab />}
      {tab === 'records' && <RecordsTab />}
      {tab === 'training' && <AdminTrainingTab />}
      {tab === 'config' && <ConfigTab />}
      {tab === 'test' && <TestApiTab />}
    </div>
  );
}
