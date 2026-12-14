export const roleNames = { employee: "Employee", manager: "Manager", admin: "Admin" };

export function roleLabel({ role, isRoot }) {
  return isRoot ? "Root admin" : roleNames[role];
}

export function canManageStaffing(role) {
  return role === "admin" || role === "manager";
}
