import React, { createContext, useContext, useState, useEffect } from 'react';
import { User, UserRole, Employee } from '../types/hrms';
import { DEMO_USERS, EMPLOYEES } from '../data/mockData';

interface AuthContextType {
  currentUser: User | null;
  activeRole: UserRole;
  superAdminMode: 'admin' | 'employee';
  currentEmployee: Employee | null;
  login: (email: string, password?: string) => boolean;
  logout: () => void;
  switchSuperAdminMode: (mode: 'admin' | 'employee') => void;
  switchAccount: (role: UserRole) => void;
  hasPermission: (permission: 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export' | 'configure') => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('nexushr_user') || 'null');
    } catch {
      return null;
    }
  });

  const [superAdminMode, setSuperAdminMode] = useState<'admin' | 'employee'>('admin');

  useEffect(() => {
    if (currentUser) {
      localStorage.setItem('nexushr_user', JSON.stringify(currentUser));
    } else {
      localStorage.removeItem('nexushr_user');
    }
  }, [currentUser]);

  const login = (email: string, _password?: string): boolean => {
    const user = DEMO_USERS.find((u) => u.email.toLowerCase() === email.toLowerCase());
    if (!user) return false;
    setCurrentUser(user);
    setSuperAdminMode('admin');
    return true;
  };

  const logout = () => {
    setCurrentUser(null);
    setSuperAdminMode('admin');
  };

  const switchSuperAdminMode = (mode: 'admin' | 'employee') => {
    if (currentUser?.role === 'super_admin') {
      setSuperAdminMode(mode);
    }
  };

  const switchAccount = (role: UserRole) => {
    const user = DEMO_USERS.find((u) => u.role === role);
    if (user) {
      setCurrentUser(user);
      setSuperAdminMode('admin');
    }
  };

  // Determine active effective role
  const effectiveRole: UserRole =
    currentUser?.role === 'super_admin' && superAdminMode === 'employee'
      ? 'employee'
      : (currentUser?.role || 'employee');

  // Associated employee record
  const currentEmployee: Employee | null = (() => {
    if (!currentUser) return null;
    if (currentUser.role === 'super_admin' && superAdminMode === 'employee') {
      // Super Admin Employee Mode: preview the employee flow as the first employee record
      return EMPLOYEES[0] || null;
    }
    return EMPLOYEES.find((e) => e._id === currentUser.employeeId || e.officialEmail === currentUser.email) || null;
  })();

  const hasPermission = (permission: 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export' | 'configure'): boolean => {
    if (!currentUser) return false;
    if (currentUser.role === 'super_admin' && superAdminMode === 'admin') return true;

    switch (effectiveRole) {
      case 'super_admin':
        return true;
      case 'hr_admin':
        return ['view', 'create', 'edit', 'approve', 'export', 'configure'].includes(permission);
      case 'manager':
        return ['view', 'approve', 'export'].includes(permission);
      case 'employee':
        return ['view'].includes(permission);
      default:
        return false;
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        activeRole: effectiveRole,
        superAdminMode,
        currentEmployee,
        login,
        logout,
        switchSuperAdminMode,
        switchAccount,
        hasPermission
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
