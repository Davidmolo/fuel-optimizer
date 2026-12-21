export type AccountManagerAuthResponse = {
  token: string;
  expires?: string;
  refreshToken?: string;
};

export type AccountManagerAssignment = {
  productId?: number;
  productName?: string;
  addons?: string[];
  firstActivation?: string | null;
  lastActivity?: string | null;
};

export type AccountManagerUser = {
  externalId: string;
  externalName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  assignments?: AccountManagerAssignment[];
};

export type AccountManagerUsersPage = {
  data: AccountManagerUser[];
  unfilteredSize?: number;
  offset?: number;
  limit?: number;
  size?: number;
};