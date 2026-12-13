import { Toaster as SonnerToaster, toast as sonnerToast } from "sonner";

export const toast = (message, type = "success", options = {}) => {
 const finalOptions = { ...options };
 
 if (type === "error" && finalOptions.duration === undefined) {
 finalOptions.duration = 5000;
 }

 if (type === "success") {
 sonnerToast.success(message, finalOptions);
 } else if (type === "error") {
 sonnerToast.error(message, finalOptions);
 } else if (type === "warning") {
 sonnerToast.warning(message, finalOptions);
 } else if (type === "info") {
 sonnerToast.info(message, finalOptions);
 } else {
 sonnerToast(message, finalOptions);
 }
};

export function Toaster(props) {
 return <SonnerToaster position="top-center" richColors theme="light" duration={3000} {...props} />;
}
