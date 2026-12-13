export const maskEmail = (email: string): string => {
  const [user, domain] = email.split('@')
  return `${user.substring(0, 2)}***@${domain}`
}
