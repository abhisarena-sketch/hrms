import React, { createContext, useContext } from 'react';

// The organization this browser tab belongs to, as resolved by the server from the hostname.
export interface TenantInfo { name: string; code: string; logo?: string }
const Ctx = createContext<TenantInfo | null>(null);
export const TenantProvider: React.FC<{ tenant: TenantInfo; children: React.ReactNode }> = ({ tenant, children }) => <Ctx.Provider value={tenant}>{children}</Ctx.Provider>;
export const useTenant = () => useContext(Ctx);
