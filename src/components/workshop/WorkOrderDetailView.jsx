"use client";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Receipt,
  Wrench,
  User,
  Bike,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileText,
  DollarSign,
  Package,
  History,
  ClipboardList,
  Edit,
  RotateCcw,
  Check,
  Truck,
  ShieldCheck,
  AlertTriangle,
  Plus,
  X,
  Info,
  Trash2,
  Pause,
  Play,
  QrCode,
  Copy,
  ExternalLink,
  MoreVertical,
  Power,
  MessageSquare
} from "lucide-react";
import WorkOrderServicesView from "./WorkOrderServicesView";
import WorkOrderCommercialScopeSection from "./WorkOrderCommercialScopeSection";
import WorkOrderHistoryView from "./WorkOrderHistoryView";
import EditWorkOrderModal from "./EditWorkOrderModal";
import WorkOrderStatusBadge from "./WorkOrderStatusBadge";
import RegisterPaymentModal from "@/components/billing/RegisterPaymentModal";
import { resolvePipelineStep } from "@/lib/workshop/workOrderPipelineConfig";

export default function WorkOrderDetailView({ ordenId, onBack }) {
  const searchParams = useSearchParams();
  const router = useRouter();

  const handleBackClick = () => {
    const returnTo = searchParams ? searchParams.get("return_to") : null;
    const isSafeInternalReturn =
      typeof returnTo === "string" &&
      returnTo.startsWith("/") &&
      !returnTo.startsWith("//") &&
      !returnTo.includes("://");

    if (isSafeInternalReturn) {
      router.push(returnTo);
      return;
    }

    if (onBack) {
      onBack();
    } else {
      router.push("/work-orders");
    }
  };

  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [permissions, setPermissions] = useState({
    puede_ver: false,
    puede_crear: false,
    puede_editar: false,
    puede_eliminar: false,
    puede_exportar: false,
    puede_asignar: false,
    puede_cerrar: false,
    puede_reabrir: false,
    puede_mover: false,
    puede_ajustar_comercial: false,
    rbac_ajustar_comercial: false,
    infra_ajustes_ready: false
  });

  const [baseVivo, setBaseVivo] = useState(0);
  const [receivedAtMonotonic, setReceivedAtMonotonic] = useState(0);
  const [tickerTimestamp, setTickerTimestamp] = useState(0);

  const hasActiveService = React.useMemo(() => {
    if (order?.tiempo_total_confiable === false) {
      return false;
    }
    return (order?.servicios || []).some(
      (s) => s.estado_servicio_codigo === "EN_PROCESO" || Number(s.estado_servicio_id) === 2
    );
  }, [order?.servicios, order?.tiempo_total_confiable]);

  const incompleteServices = React.useMemo(() => {
    return (order?.servicios || [])
      .filter((s) => s.activo !== false && !Boolean(s.excluida_alcance))
      .filter((service) => {
        const id = Number(service.estado_servicio_id || service.estado_id || 0);
        const code = String(
          service.estado_servicio_codigo ||
          service.estado_codigo ||
          service.estado ||
          ""
        ).trim().toUpperCase();
        const name = String(
          service.estado_servicio_nombre ||
          service.estado_nombre ||
          ""
        ).trim().toUpperCase();

        const isClosed =
          id === 3 || // 3 = COMPLETADO
          id === 4 || // 4 = CANCELADO
          ["COMPLETADO", "FINALIZADO", "CANCELADO", "ANULADO", "INACTIVO"].includes(code) ||
          ["COMPLETADO", "FINALIZADO", "CANCELADO", "ANULADO", "INACTIVO"].includes(name);

        return !isClosed;
      });
  }, [order?.servicios]);

  const hasIncompleteServices = incompleteServices.length > 0;

  const totalServiciosYRepuestos = React.useMemo(() => {
    const servicesCount = (order?.servicios || []).filter((s) => s.activo !== false && !Boolean(s.excluida_alcance)).length;
    const productsCount = (order?.productos || []).filter((p) => p.activo !== false && !Boolean(p.excluida_alcance)).length;
    return servicesCount + productsCount;
  }, [order?.servicios, order?.productos]);

  const hasZeroBillableScope = Boolean(
    order?.origen_cotizacion_id &&
      order?.commercial_overview?.resumen_comparativo?.sin_conceptos_en_alcance
  );
  const hasZeroBillableNow = Boolean(
    order?.origen_cotizacion_id &&
      order?.commercial_overview?.resumen_comparativo?.sin_conceptos_facturables
  );

  useEffect(() => {
    if (!hasActiveService) return;

    const interval = setInterval(() => {
      setTickerTimestamp(performance.now());
    }, 1000);

    return () => clearInterval(interval);
  }, [hasActiveService]);

  const segundosEnVivo = React.useMemo(() => {
    if (!hasActiveService) {
      return Number(order?.total_tiempo_transcurrido_vivo ?? 0);
    }
    const elapsedAfterResponse = Math.max(0, Math.floor((tickerTimestamp - receivedAtMonotonic) / 1000));
    return baseVivo + elapsedAfterResponse;
  }, [baseVivo, receivedAtMonotonic, hasActiveService, tickerTimestamp, order?.total_tiempo_transcurrido_vivo]);

  const formatFriendlyDuration = (totalSeconds) => {
    const secs = Number(totalSeconds || 0);
    if (secs <= 0) return "0 s";

    const hours = Math.floor(secs / 3600);
    const minutes = Math.floor((secs % 3600) / 60);
    const remainingSeconds = secs % 60;

    if (hours > 0) {
      if (minutes > 0) {
        return `${hours} h ${minutes} min`;
      }
      return `${hours} h`;
    }

    if (minutes > 0) {
      if (remainingSeconds > 0) {
        return `${minutes} min ${remainingSeconds} s`;
      }
      return `${minutes} min`;
    }

    return `${remainingSeconds} s`;
  };
  const [activeTab, setActiveTab] = useState("resumen"); // 'resumen' | 'servicios' | 'historial'

  // Change status & edit order modal state
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [catalogs, setCatalogs] = useState({ estados: [], mecanicos: [] });
  const [newStatusId, setNewStatusId] = useState("");
  const [newMecanicoId, setNewMecanicoId] = useState("");
  const [newPrioridadId, setNewPrioridadId] = useState("");
  const [changeNotes, setChangeNotes] = useState("");
  const [selectedServiceToReopen, setSelectedServiceToReopen] = useState("");
  const [personaRecibeInput, setPersonaRecibeInput] = useState("");
  const [confirmarEntregaCheck, setConfirmarEntregaCheck] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [modalError, setModalError] = useState(null);

  // Dedicated Reopen Repair Modal State
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenSelectedServiceId, setReopenSelectedServiceId] = useState("");
  const [submittingReopen, setSubmittingReopen] = useState(false);
  const [reopenModalError, setReopenModalError] = useState(null);

  // Dedicated Delete Work Order Modal State
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [isDeletingOrder, setIsDeletingOrder] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  // Next actions checklist local state
  const [nextTasks, setNextTasks] = useState([]);
  const [newTaskInput, setNewTaskInput] = useState("");
  const [showAddTaskInput, setShowAddTaskInput] = useState(false);

  const abortControllerRef = useRef(null);

  const fetchOrderDetail = useCallback(async (isSilent = false) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (!isSilent && !order) {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await fetch(`/api/taller/ordenes/${ordenId}`, { signal: controller.signal });
      const payload = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          if (typeof window !== "undefined" && window.location.pathname !== "/login") {
            window.location.replace("/login");
          }
          return;
        }

        let title = "No pudimos cargar la orden";
        let message = payload.message || payload.error || "No se pudo cargar la orden de trabajo.";
        if (res.status === 400) {
          title = "Identificador de orden inválido";
          message = payload.message || "Identificador de orden inválido.";
        } else if (res.status === 403) {
          title = "No tienes permiso para consultar esta orden";
          message = payload.message || "No tienes permiso para consultar esta orden.";
        } else if (res.status === 404) {
          title = "La orden solicitada no existe";
          message = payload.message || "La orden solicitada no existe.";
        } else if (res.status === 500) {
          title = "No pudimos cargar la orden";
          message = payload.message || "No pudimos cargar la orden. Inténtalo nuevamente.";
        }

        setError({
          status: res.status,
          title,
          message
        });
        return;
      }

      const orderData = payload?.data ?? payload?.order ?? payload;

      if (!orderData || typeof orderData !== "object" || !orderData.orden_id) {
        setError({
          status: 500,
          title: "No pudimos cargar la orden",
          message: "La respuesta del servidor no contiene los datos esperados."
        });
        return;
      }

      const permVer = res.headers.get("x-perm-ver") !== "false";
      const permCrear = res.headers.get("x-perm-crear") === "true" || orderData.permisos?.puede_crear === true;
      const permEditar = res.headers.get("x-perm-editar") === "true" || orderData.permisos?.puede_editar === true;
      const permEliminar = res.headers.get("x-perm-eliminar") === "true" || orderData.puede_eliminar === true || orderData.permisos?.puede_eliminar === true;
      const permExportar = res.headers.get("x-perm-exportar") === "true" || orderData.permisos?.puede_exportar === true;
      const permAsignar = res.headers.get("x-perm-asignar") === "true" || orderData.permisos?.puede_asignar === true;
      const permCerrar = res.headers.get("x-perm-cerrar") === "true" || orderData.permisos?.puede_cerrar === true;
      const permReabrir = res.headers.get("x-perm-reabrir") === "true" || orderData.permisos?.puede_reabrir === true;
      const permMover = res.headers.get("x-perm-mover") === "true" || orderData.permisos?.puede_mover === true;

      setPermissions({
        puede_ver: permVer,
        puede_crear: permCrear,
        puede_editar: permEditar,
        puede_eliminar: permEliminar,
        puede_exportar: permExportar,
        puede_asignar: permAsignar,
        puede_cerrar: permCerrar,
        puede_reabrir: permReabrir,
        puede_mover: permMover,
        puede_ajustar_comercial: orderData.permisos?.puede_ajustar_comercial === true,
        rbac_ajustar_comercial: orderData.permisos?.rbac_ajustar_comercial === true,
        infra_ajustes_ready: orderData.permisos?.infra_ajustes_ready === true
      });

      setOrder(orderData);
      setBaseVivo(Number(orderData.total_tiempo_transcurrido_vivo || 0));
      const monotonicNow = performance.now();
      setReceivedAtMonotonic(monotonicNow);
      setTickerTimestamp(monotonicNow);
      setNewStatusId(String(orderData.estado_orden_id));
      let mecId = orderData.mecanico_usuario_id ? String(orderData.mecanico_usuario_id) : "";
      setNewMecanicoId(mecId);
      setNewPrioridadId(orderData.prioridad_id ? String(orderData.prioridad_id) : "2");

      // Initialize next actions dynamically from order services & state
      if (orderData.servicios && orderData.servicios.length > 0) {
        const generatedTasks = orderData.servicios.map((s, idx) => ({
          id: s.orden_servicio_id || idx + 1,
          text: `Ejecutar ${s.tipo_servicio_nombre || "Servicio de Taller"}`,
          done: s.estado_servicio_codigo === "COMPLETADO" || s.estado_servicio_id === 4
        }));
        generatedTasks.push({
          id: "delivery-notify",
          text: `Notificar a ${orderData.cliente_nombre || "cliente"} para retiro`,
          done: orderData.estado_orden_id >= 7
        });
        setNextTasks(generatedTasks);
      } else {
        setNextTasks([
          { id: 1, text: "Realizar inspección inicial y diagnóstico", done: orderData.estado_orden_id > 1 },
          { id: 2, text: "Generar presupuesto y solicitar aprobación", done: orderData.estado_orden_id > 2 },
          { id: 3, text: `Notificar a ${orderData.cliente_nombre || "cliente"} para retiro`, done: orderData.estado_orden_id >= 7 }
        ]);
      }

      // Fetch catalogs strictly from /api/taller/catalogos
      const catRes = await fetch("/api/taller/catalogos", { signal: controller.signal });
      if (catRes.ok) {
        const catData = await catRes.json();
        setCatalogs({
          estados: catData.estados_orden_trabajo || catData.data?.estados_orden_trabajo || catData.estados || [],
          prioridades: catData.prioridades || catData.data?.prioridades || [],
          mecanicos: catData.mecanicos || catData.data?.mecanicos || []
        });
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      console.error("fetchOrderDetail Error:", err);
      if (!isSilent) {
        setError({
          status: 500,
          title: "Error de conexión",
          message: err.message || "No pudimos cargar la orden. Inténtalo nuevamente."
        });
      }
    } finally {
      if (!isSilent) {
        setLoading(false);
      }
    }
  }, [ordenId]);

  const refreshSilently = () => fetchOrderDetail(true);

  useEffect(() => {
    if (ordenId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchOrderDetail(false);
    }
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [ordenId, fetchOrderDetail]);

  const [toast, setToast] = useState(null);
  const toastTimeoutRef = useRef(null);

  const showToast = (msg, type = "success", title = null, duration = 4500, subtext = null) => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
    }
    if (typeof msg === "object" && msg !== null && msg.text) {
      setToast(msg);
      toastTimeoutRef.current = setTimeout(() => setToast(null), msg.duration || duration);
    } else {
      setToast({ text: String(msg || ""), type, title, subtext });
      toastTimeoutRef.current = setTimeout(() => setToast(null), duration);
    }
  };

  const showErrorToast = (msg, title = "Error u Operación", duration = 5000) => showToast(msg, "error", title, duration);
  const showWarningToast = (msg, title = "Aviso de Operación", duration = 6500, subtext = null) => showToast(msg, "warning", title, duration, subtext);
  const showInfoToast = (msg, title = "Información", duration = 7500, subtext = null) => showToast(msg, "info", title, duration, subtext);
  const showSuccessToast = (msg, title = "Confirmación", duration = 4500) => showToast(msg, "success", title, duration);

  const [loadingStateChange, setLoadingStateChange] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [invoiceForPayment, setInvoiceForPayment] = useState(null);
  const deliveryCompletedRef = useRef(false);
  const [isSendingStatus, setIsSendingStatus] = useState(false);

  const handleSendStatusNotification = async () => {
    if (isSendingStatus) return;
    setIsSendingStatus(true);
    try {
      const res = await fetch(`/api/taller/ordenes/${ordenId}/notificaciones/estado`, {
        method: "POST",
        headers: { "Content-Type": "application/json" }
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showSuccessToast(data.message || "Notificación enviada a la cola de envío.");
      } else if (data.missingPhone || data.error === "MISSING_PHONE") {
        showErrorToast("El cliente no tiene un teléfono válido registrado.");
      } else {
        showErrorToast("No fue posible enviar la notificación.");
      }
    } catch (err) {
      console.error("Error al enviar notificación de estado:", err);
      showErrorToast("No fue posible enviar la notificación.");
    } finally {
      setIsSendingStatus(false);
    }
  };

  // Tracking state and operations
  const [trackingData, setTrackingData] = useState(null);
  const [loadingTracking, setLoadingTracking] = useState(false);
  const [trackingActionLoading, setTrackingActionLoading] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [secondaryTrackingMenuOpen, setSecondaryTrackingMenuOpen] = useState(false);

  const fetchTrackingInfo = useCallback(async () => {
    if (!ordenId) return;
    setLoadingTracking(true);
    try {
      const res = await fetch(`/api/taller/ordenes/${ordenId}/tracking`);
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.tracking) {
          setTrackingData(json.tracking);
        }
      }
    } catch (err) {
      console.error("Error fetching tracking:", err);
    } finally {
      setLoadingTracking(false);
    }
  }, [ordenId]);

  useEffect(() => {
    if (ordenId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchTrackingInfo();
    }
  }, [ordenId, fetchTrackingInfo]);

  const handleCopyTrackingLink = () => {
    if (!trackingData?.publicUrl) return;
    navigator.clipboard.writeText(trackingData.publicUrl);
    setCopiedLink(true);
    showSuccessToast("Enlace de seguimiento copiado al portapapeles.", "Enlace Copiado");
    setTimeout(() => setCopiedLink(false), 3000);
  };

  const handleRegenerateTracking = async () => {
    if (!window.confirm("¿Estás seguro de regenerar el enlace? El enlace anterior dejará de funcionar inmediatamente.")) {
      return;
    }
    setTrackingActionLoading(true);
    try {
      const res = await fetch(`/api/taller/ordenes/${ordenId}/tracking/regenerar`, {
        method: "POST"
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setTrackingData(json.tracking);
        showSuccessToast("Enlace de seguimiento regenerado. El anterior ha sido invalidado.", "Enlace Actualizado");
      } else {
        showErrorToast(json.message || "Error al regenerar enlace", "Error");
      }
    } catch (err) {
      console.error(err);
      showErrorToast("Error al regenerar enlace de seguimiento.", "Error de Conexión");
    } finally {
      setTrackingActionLoading(false);
    }
  };

  const handleToggleTrackingStatus = async () => {
    if (!trackingData) return;
    const isCurrentlyActive = trackingData.activo;
    const actionUrl = isCurrentlyActive
      ? `/api/taller/ordenes/${ordenId}/tracking/desactivar`
      : `/api/taller/ordenes/${ordenId}/tracking/activar`;

    if (isCurrentlyActive && !window.confirm("¿Deseas desactivar el seguimiento público? Los clientes verán un mensaje de no encontrado.")) {
      return;
    }

    setTrackingActionLoading(true);
    try {
      const res = await fetch(actionUrl, { method: "POST" });
      const json = await res.json();
      if (res.ok && json.success) {
        if (isCurrentlyActive) {
          setTrackingData(prev => prev ? { ...prev, activo: false } : null);
          showWarningToast("El seguimiento público ha sido desactivado.", "Seguimiento Desactivado");
        } else {
          setTrackingData(json.tracking);
          showSuccessToast("El seguimiento público ha sido activado.", "Seguimiento Activado");
        }
      } else {
        showErrorToast(json.message || "Error al actualizar estado de seguimiento", "Error");
      }
    } catch (err) {
      console.error(err);
      showErrorToast("Error de conexión al actualizar estado.", "Error");
    } finally {
      setTrackingActionLoading(false);
    }
  };

  const completeDelivery = async (notes = "") => {
    try {
      setLoadingStateChange(true);
      const res = await fetch(`/api/taller/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          estado_orden_id: 8,
          accion: "ENTREGAR_A_CLIENTE",
          observacion_cambio_estado: notes || "Entrega al cliente completada."
        })
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.error === "PAYMENT_REQUIRED" && data.factura) {
          setInvoiceForPayment(data.factura);
          setPaymentModalOpen(true);
          showInfoToast(`La factura aún tiene un saldo pendiente de RD$ ${Number(data.factura.balance_pendiente || 0).toFixed(2)}. Complete el pago para entregar la orden.`);
          return;
        }
        throw new Error(data.message || data.title || "No se pudo completar la entrega de la orden.");
      }

      deliveryCompletedRef.current = true;
      showSuccessToast("Orden entregada correctamente.");
      await fetchOrderDetail(true);
    } catch (err) {
      console.error("Error al completar entrega:", err);
      showErrorToast(err.message || "Error al entregar la orden.");
    } finally {
      setLoadingStateChange(false);
    }
  };

  const handlePaymentSuccess = async (paymentResult) => {
    showSuccessToast("Pago registrado correctamente.");
    const updatedFac = paymentResult?.factura;
    const nuevoBalance = Number(updatedFac?.balance_pendiente ?? 0);
    const nuevoEstado = updatedFac?.estado;

    if (nuevoBalance <= 0.009 || nuevoEstado === "PAGADA") {
      setPaymentModalOpen(false);
      setInvoiceForPayment(null);
      await completeDelivery();
    } else {
      showWarningToast(`La factura aún tiene un saldo pendiente de RD$ ${nuevoBalance.toFixed(2)}. Complete el pago para entregar la orden.`);
      if (updatedFac) {
        setInvoiceForPayment(prev => ({
          ...prev,
          ...updatedFac,
          balance_pendiente: nuevoBalance,
          monto_pagado: Number(updatedFac.monto_pagado || 0)
        }));
      }
      await fetchOrderDetail(true);
    }
  };

  const handleClosePaymentModal = () => {
    setPaymentModalOpen(false);
    if (!deliveryCompletedRef.current && invoiceForPayment) {
      const bal = Number(invoiceForPayment.balance_pendiente || 0);
      const cond = String(invoiceForPayment.condicion_venta || "CONTADO").toUpperCase();
      if (cond !== "CREDITO" && bal > 0.009) {
        showWarningToast("Debe registrar el pago para completar la entrega de una factura de contado.");
      }
    }
    setInvoiceForPayment(null);
    fetchOrderDetail(true);
  };

  const handleTransitionState = async (targetStateId, notes = "") => {
    if (loadingStateChange) return;

    if ((targetStateId === 7 || targetStateId === 8) && hasIncompleteServices) {
      showInfoToast(
        "Para avanzar a Lista para Entrega o Entregar la orden, primero debes completar todos los servicios pendientes de la orden.",
        "SERVICIOS PENDIENTES",
        8000,
        `Servicios pendientes: ${incompleteServices.map(s => s.codigo_servicio || s.tipo_servicio_nombre || 'Servicio').join(', ')}`
      );
      return;
    }

    if (targetStateId === 8) {
      setLoadingStateChange(true);
      setModalError(null);
      deliveryCompletedRef.current = false;

      try {
        // 1. Obtener o generar factura activa para la orden
        const invRes = await fetch(`/api/taller/facturacion/ordenes/${ordenId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" }
        });
        const invData = await invRes.json();

        if (!invRes.ok || !invData.success || !invData.factura) {
          throw new Error(invData.message || invData.error || "No se pudo obtener o generar la factura de la orden.");
        }

        const fac = invData.factura;
        const facTotal = Number(fac.total || fac.total_factura || 0);
        const facPagado = Number(fac.monto_pagado || 0);
        const facBalance = Number(
          fac.balance_pendiente != null && !isNaN(Number(fac.balance_pendiente))
            ? fac.balance_pendiente
            : Math.max(0, facTotal - facPagado)
        );
        const condicion = String(fac.condicion_venta || "CONTADO").toUpperCase();

        // 2. Si la factura es CONTADO y tiene saldo pendiente > 0, abrir modal Registrar Pago inmediatamente
        if (condicion !== "CREDITO" && facTotal > 0 && facBalance > 0.009) {
          setInvoiceForPayment({
            ...fac,
            total: facTotal,
            total_factura: facTotal,
            monto_pagado: facPagado,
            balance_pendiente: facBalance
          });
          setPaymentModalOpen(true);
          setLoadingStateChange(false);
          return;
        }

        // 3. Si ya está pagada o total = 0 o es crédito, completar entrega directamente
        await completeDelivery(notes);
      } catch (err) {
        console.error("Error en flujo de entrega:", err);
        const errorMsg = err.message || "Error al procesar la entrega de la orden.";
        showErrorToast(errorMsg);
        setModalError({ title: "Error en Entrega", description: errorMsg });
        setLoadingStateChange(false);
      }
      return;
    }

    setLoadingStateChange(true);
    setModalError(null);
    try {
      const payload = targetStateId === 7 
        ? { accion: "MARCAR_LISTA_ENTREGA", estado_orden_id: 7, observacion_cambio_estado: notes }
        : { estado_orden_id: targetStateId, observacion_cambio_estado: notes };

      const res = await fetch(`/api/taller/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        const errorKey = data.error;
        const msg = data.message || data.title || "No se pudo cambiar el estado de la orden.";

        if (errorKey === "ORDER_HAS_INCOMPLETE_SERVICES" || errorKey === "ORDER_NOT_READY_FOR_DELIVERY") {
          const incompletos = data?.data?.servicios_incompletos || data?.servicios_incompletos || [];
          const codes = incompletos.map(s => s.codigo_servicio).filter(Boolean).join(", ");
          const subtext = codes ? `Servicios pendientes: ${codes}` : null;
          showInfoToast(
            "Para marcar la orden como lista para entrega, primero debes completar todos los servicios pendientes, en proceso o pausados.",
            "ORDEN CON SERVICIOS PENDIENTES",
            8000,
            subtext
          );
        } else if (errorKey === "ORDER_NOT_IN_REPAIR") {
          showInfoToast(
            data.message || "La orden debe estar en Reparación para modificar sus servicios o repuestos.",
            "ORDEN NO ESTÁ EN REPARACIÓN",
            6500
          );
        } else if (errorKey === "OT_SIN_CONCEPTOS_FACTURABLES") {
          showInfoToast(
            data.message || "La orden no posee conceptos ejecutados o consumidos facturables.",
            "ORDEN SIN CONCEPTOS FACTURABLES",
            8000
          );
        } else if (errorKey === "INVALID_SERVICE_TRANSITION" || errorKey === "TRANSITION_NOT_ALLOWED") {
          showInfoToast(
            data.message || "La transición de estado solicitada no está permitida en este momento.",
            "RESTRICCIÓN DE PROCESO",
            6500
          );
        } else {
          showErrorToast(msg);
        }

        setModalError({ title: "No se pudo cambiar el estado", description: msg });
        return;
      }
      showSuccessToast(data.message || "Estado de la orden actualizado.");
      await fetchOrderDetail(true);
    } catch (err) {
      showErrorToast("Error al conectar con el servidor.");
      setModalError({ title: "Error de conexión", description: "Error al cambiar el estado de la orden." });
    } finally {
      setLoadingStateChange(false);
    }
  };

  const handleConfirmReopen = async (e) => {
    if (e) e.preventDefault();
    if (submittingReopen) return;
    if (!reopenReason.trim()) {
      setReopenModalError("El motivo de reapertura es obligatorio.");
      return;
    }

    setSubmittingReopen(true);
    setReopenModalError(null);

    try {
      const payload = {
        estado_orden_id: 5,
        accion: "REABRIR_REPARACION",
        motivo_reapertura: reopenReason.trim(),
        observacion: reopenReason.trim()
      };

      if (reopenSelectedServiceId) {
        payload.orden_servicio_id = parseInt(reopenSelectedServiceId, 10);
      }

      const res = await fetch(`/api/taller/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        throw new Error(res.ok ? "Respuesta inválida del servidor." : `Error del servidor (${res.status})`);
      }

      if (!res.ok) {
        setReopenModalError(data?.message || data?.error || "No fue posible reabrir la reparación.");
        return;
      }

      setReopenModalOpen(false);
      setReopenReason("");
      setReopenSelectedServiceId("");
      await fetchOrderDetail(true);
      setActiveTab("servicios");
      showInfoToast(
        "La orden volvió a Reparación. Ya puedes agregar o modificar servicios y repuestos.",
        "REPARACIÓN REABIERTA",
        7000
      );
    } catch (err) {
      console.error("handleConfirmReopen Error:", err);
      setReopenModalError(err.message || "Error al conectar con el servidor.");
    } finally {
      setSubmittingReopen(false);
    }
  };

  const [holdModalOpen, setHoldModalOpen] = useState(false);
  const [holdReason, setHoldReason] = useState("");
  const [holdModalError, setHoldModalError] = useState(null);
  const [submittingHold, setSubmittingHold] = useState(false);

  const handleConfirmHold = async (e) => {
    if (e) e.preventDefault();
    if (submittingHold) return;
    const trimmed = holdReason.trim();
    if (trimmed.length < 5) {
      setHoldModalError("El motivo de hold es obligatorio y debe tener al menos 5 caracteres.");
      return;
    }
    if (trimmed.length > 500) {
      setHoldModalError("El motivo de hold no puede exceder los 500 caracteres.");
      return;
    }

    setSubmittingHold(true);
    setHoldModalError(null);

    try {
      const payload = {
        estado_orden_id: 2,
        accion: "PONER_EN_HOLD",
        motivo_hold: trimmed,
        observacion_cambio_estado: trimmed
      };

      const res = await fetch(`/api/taller/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        throw new Error(res.ok ? "Respuesta inválida del servidor." : `Error del servidor (${res.status})`);
      }

      if (!res.ok) {
        setHoldModalError(data?.message || data?.error || "No fue posible poner la orden en HOLD.");
        return;
      }

      setHoldModalOpen(false);
      setHoldReason("");
      await fetchOrderDetail(true);
      showInfoToast(
        "La orden se encuentra en HOLD. Los trabajos y modificaciones de servicios quedan pausados.",
        "ORDEN EN HOLD",
        7000,
        `Motivo: ${trimmed}`
      );
    } catch (err) {
      console.error("handleConfirmHold Error:", err);
      setHoldModalError(err.message || "Error al conectar con el servidor.");
    } finally {
      setSubmittingHold(false);
    }
  };

  const handleUpdateOrderState = async (e) => {
    e.preventDefault();
    if (updatingStatus) return;
    setUpdatingStatus(true);
    setModalError(null);
    try {
      const parsedStatus = parseInt(newStatusId, 10);
      const payload = {
        estado_orden_id: parsedStatus,
        prioridad_id: newPrioridadId ? parseInt(newPrioridadId, 10) : null,
        prioridad_orden_id: newPrioridadId ? parseInt(newPrioridadId, 10) : null,
        observacion_interna: changeNotes || undefined,
        observacion_cambio_estado: changeNotes || undefined
      };

      const res = await fetch(`/api/taller/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const data = await res.json();

      if (!res.ok) {
        const errorKey = data.error;

        if (errorKey === "ORDER_HAS_INCOMPLETE_SERVICES" || errorKey === "ORDER_NOT_READY_FOR_DELIVERY") {
          const incompletos = data?.data?.servicios_incompletos || data?.servicios_incompletos || [];
          const codes = incompletos.map(s => s.codigo_servicio).filter(Boolean).join(", ");
          const subtext = codes ? `Servicios pendientes: ${codes}` : null;
          showInfoToast(
            "Para marcar la orden como lista para entrega, primero debes completar todos los servicios pendientes, en proceso o pausados.",
            "ORDEN CON SERVICIOS PENDIENTES",
            8000,
            subtext
          );
        } else if (errorKey === "ORDER_NOT_IN_REPAIR") {
          showInfoToast(
            data.message || "La orden debe estar en Reparación para modificar sus servicios o repuestos.",
            "ORDEN NO ESTÁ EN REPARACIÓN",
            6500
          );
        } else if (errorKey === "OT_SIN_CONCEPTOS_FACTURABLES") {
          showInfoToast(
            data.message || "La orden no posee conceptos ejecutados o consumidos facturables.",
            "ORDEN SIN CONCEPTOS FACTURABLES",
            8000
          );
        } else if (errorKey === "INVALID_SERVICE_TRANSITION" || errorKey === "TRANSITION_NOT_ALLOWED") {
          showInfoToast(
            data.message || "La transición de estado solicitada no está permitida en este momento.",
            "RESTRICCIÓN DE PROCESO",
            6500
          );
        }

        let errTitle = data.title || "No pudimos guardar los cambios";
        let errDesc = data.message || "Inténtalo nuevamente en unos momentos.";

        if (res.status === 401) {
          errTitle = "Tu sesión ha expirado";
          errDesc = "Inicia sesión nuevamente para continuar.";
        } else if (res.status === 403) {
          errTitle = "Acceso denegado";
          errDesc = data.message || "No tienes permiso para editar esta orden.";
        } else if (res.status === 409) {
          errTitle = "Transición no permitida";
          errDesc = data.message || "Transición de estado no permitida.";
        }

        setModalError({ title: errTitle, description: errDesc });
        return;
      }

      setStatusModalOpen(false);
      setChangeNotes("");
      setModalError(null);
      showSuccessToast(data.message || "Orden de trabajo actualizada.");
      refreshSilently();
    } catch (err) {
      setModalError({
        title: "No pudimos guardar los cambios",
        description: "Inténtalo nuevamente en unos momentos."
      });
    } finally {
      setUpdatingStatus(false);
    }
  };

  const toggleTask = (id) => {
    setNextTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t))
    );
  };

  const handleAddTask = (e) => {
    e.preventDefault();
    if (!newTaskInput.trim()) return;
    setNextTasks((prev) => [
      ...prev,
      { id: Date.now(), text: newTaskInput.trim(), done: false }
    ]);
    setNewTaskInput("");
    setShowAddTaskInput(false);
  };

  const handleDeleteOrder = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const trimmed = (deleteReason || "").trim();
    if (!trimmed || trimmed.length < 5) {
      setDeleteError("El motivo de eliminación es obligatorio y debe contener al menos 5 caracteres.");
      return;
    }
    if (trimmed.length > 1000) {
      setDeleteError("El motivo de eliminación no puede exceder 1000 caracteres.");
      return;
    }

    setIsDeletingOrder(true);
    setDeleteError(null);

    try {
      const res = await fetch(`/api/taller/ordenes/${ordenId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ motivo_eliminacion: trimmed })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(data.message || data.error || "Error al eliminar la orden de trabajo.");
        return;
      }

      setDeleteModalOpen(false);
      showSuccessToast(data.message || "Orden de trabajo eliminada correctamente.");
      if (onBack) {
        onBack();
      } else {
        router.push("/workshop?view=work_orders");
      }
    } catch (err) {
      console.error("handleDeleteOrder error:", err);
      setDeleteError("Error de conexión al eliminar la orden de trabajo.");
    } finally {
      setIsDeletingOrder(false);
    }
  };



  if (loading || (!order && !error)) {
    return (
      <div className="p-12 flex flex-col items-center justify-center bg-card border border-border rounded-xl text-foreground-muted gap-3 font-mono">
        <Loader2 className="w-8 h-8 animate-spin text-[#bfce7f]" />
        <span className="text-xs">Cargando Detalle de Orden de Trabajo...</span>
      </div>
    );
  }

  if (error) {
    const errorTitle = (error && typeof error === 'object') ? (error.title || "No pudimos cargar la orden") : "No pudimos cargar la orden";
    const errorMessage = (error && typeof error === 'object') ? (error.message || "No se pudo recuperar la orden solicitada.") : (typeof error === 'string' ? error : "No se pudo recuperar la orden solicitada.");
    const isRetryable = error && typeof error === 'object' && error.status === 500;

    const handleBackToList = () => {
      handleBackClick();
    };

    return (
      <div className="p-6 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-xs flex flex-col gap-3 font-mono">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-400" />
            <div>
              <span className="font-bold text-sm block font-sans text-rose-200">{errorTitle}</span>
              <span className="text-rose-300 text-xs font-sans">{errorMessage}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isRetryable && (
              <button
                onClick={() => fetchOrderDetail()}
                disabled={loading}
                className="px-4 py-2 bg-primary hover:bg-primary-hover text-primary-foreground rounded-xl font-bold uppercase transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-primary-foreground" />
                    <span>Cargando...</span>
                  </>
                ) : (
                  "Reintentar"
                )}
              </button>
            )}
            <button
              onClick={handleBackToList}
              className="px-4 py-2 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 rounded-xl font-bold uppercase transition-colors"
            >
              Volver al Listado
            </button>
          </div>
        </div>
      </div>
    );
  }

  // CHECKPOINT: FIX-TALLER-FLUJO-ESTADO-1
  // Pipeline Stepper Definitions resolved from canonical shared configuration
  const pipelineResolution = resolvePipelineStep(order.estado_codigo, order.estado_orden_id);
  const currentStepIndex = pipelineResolution.currentStepIndex;
  const isOrderHold = pipelineResolution.isHold;

  const STEP_ICONS = {
    RECIBIDA: Check,
    REPARACION: Wrench,
    LISTA_ENTREGA: Truck,
    ENTREGADA: ShieldCheck,
  };

  const PIPELINE_STEPS = pipelineResolution.steps.map((s) => ({
    ...s,
    icon: STEP_ICONS[s.key] || Check,
  }));

  const getPipelineLabel = (step) => step.label;
  const getPipelineActiveColor = (step) => step.activeColor;

  // Extract services, labor items, and products from live backend API or order object
  const servicesList = (order.resumen_financiero?.servicios || order.servicios || []).map((s) => ({
    servicio_id: s.servicio_id,
    descripcion: s.tipo_servicio_nombre || s.descripcion_servicio || s.descripcion || "Servicio",
    observacion_tecnica: s.observacion_tecnica || s.observaciones || s.motivo_sin_mano_obra || s.diagnostico_preliminar || "",
    mecanico_nombre: s.mecanico_nombre || "Sin asignar",
    estado_nombre: s.estado_servicio_nombre || "Pendiente",
    cantidad: Number(s.cantidad ?? 1),
    precio_unitario: Number(s.precio_unitario || s.precio_acordado || 0),
    descuento: Number(s.descuento ?? s.valor_descuento ?? 0),
    subtotal: Number(s.subtotal ?? s.precio_acordado ?? 0),
    excluida_alcance: Boolean(s.excluida_alcance),
    origen_cotizacion: Boolean(s.origen_cotizacion)
  }));

  const rawLabor = order.resumen_financiero?.mano_obra ||
    (order.servicios || []).flatMap((s) => (s.mano_obra || []));

  const laborList = rawLabor
    .filter((m) => Boolean(m.detalle_mano_obra && String(m.detalle_mano_obra).trim() !== ""))
    .map((m) => ({
      mano_obra_id: m.mano_obra_id || m.id,
      servicio_id: m.orden_servicio_id,
      detalle_mano_obra: String(m.detalle_mano_obra).trim(),
      horas_reales: Number(m.horas_reales || m.horas_trabajadas || 1),
      costo_hora: Number(m.costo_hora || 0),
      subtotal: Number(m.subtotal || m.costo_total || (Number(m.horas_trabajadas || 1) * Number(m.costo_hora || 0)))
    }));

  const productsList = (order.resumen_financiero?.productos ||
    [
      ...(order.productos || order.repuestos || []),
      ...(order.servicios || []).flatMap((s) => s.productos || [])
    ].filter((p, idx, self) => self.findIndex(x => (x.orden_producto_id || x.id) === (p.orden_producto_id || p.id)) === idx))
    .map((p) => ({
      orden_producto_id: p.orden_producto_id || p.id,
      producto_nombre: p.producto_nombre || p.nombre || "Producto / Repuesto",
      cantidad: Number(p.cantidad ?? 1),
      precio_unitario: Number(p.precio_unitario || 0),
      descuento: Number(p.descuento ?? p.valor_descuento ?? 0),
      subtotal: Number(p.subtotal ?? 0),
      excluida_alcance: Boolean(p.excluida_alcance),
      origen_cotizacion: Boolean(p.origen_cotizacion)
    }));

  const financialItems = [
    ...servicesList.map((s) => ({
      nombre: s.descripcion || s.tipo_servicio_nombre || "Servicio",
      cantidad: Number(s.cantidad || 1),
      precio: Number(s.precio_unitario || 0),
      total: Number(s.subtotal || 0)
    })),
    ...laborList.map((m) => ({
      nombre: `Mano de Obra: ${m.detalle_mano_obra || m.descripcion || "Mano de Obra"}`,
      cantidad: Number(m.horas_reales || m.horas_trabajadas || 1),
      precio: Number(m.costo_hora || 0),
      total: Number(m.subtotal || 0)
    })),
    ...productsList.map((p) => ({
      nombre: p.producto_nombre || p.nombre || "Producto / Repuesto",
      cantidad: Number(p.cantidad || 1),
      precio: Number(p.precio_unitario || 0),
      total: Number(p.subtotal || 0)
    }))
  ];

  const subtotalServicios = Number(order.subtotal_servicios ?? servicesList.reduce((acc, s) => acc + Number(s.subtotal || 0), 0));
  const subtotalManoObra = Number(order.subtotal_mano_obra ?? laborList.reduce((acc, m) => acc + Number(m.subtotal || 0), 0));
  const subtotalProductos = Number(order.subtotal_productos ?? order.subtotal_repuestos ?? productsList.reduce((acc, p) => acc + Number(p.subtotal || 0), 0));

  const totalDescuentos = Number(order.descuento_servicios || 0) + Number(order.descuento_productos || 0) + Number(order.otros_descuentos || 0);
  const subtotalBruto = Number(order.subtotal_bruto ?? (subtotalServicios + subtotalManoObra + subtotalProductos));
  const subtotalNeto = Number(order.subtotal_neto ?? (subtotalBruto - totalDescuentos));
  const impuesto = Number(order.impuesto || 0);
  const totalEstimado = Number(order.total_orden ?? (subtotalNeto + impuesto));

  const formatDuration = (totalSeconds) => {
    const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainingSeconds = seconds % 60;

    if (hours > 0) {
      return `${hours} h ${minutes} min ${remainingSeconds} s`;
    }

    if (minutes > 0) {
      return `${minutes} min ${remainingSeconds} s`;
    }

    return `${remainingSeconds} s`;
  };

  // Dynamic Metrics reading order.progreso contract
  const repairProgressPercent = Math.min(
    100,
    Math.max(0, Number(order.progreso?.porcentaje ?? order.progreso_porcentaje ?? 0))
  );

  const horasRegistradasText = formatFriendlyDuration(segundosEnVivo);

  const horasEstimadasText = order.horas_estimadas !== undefined && order.horas_estimadas !== null
    ? `${Number(order.horas_estimadas).toFixed(1)} h`
    : "N/A";

  const isHold = Number(order.estado_orden_id) === 2 || order.estado_codigo === "HOLD";
  const latestHoldEvent = isHold
    ? (order.historial || []).find(
        (h) => (Number(h.estado_nuevo_id) === 2 || h.estado_nuevo_codigo === "HOLD") && Boolean(h.comentario)
      )
    : null;

  const formatHoldDate = (dateStr) => {
    if (!dateStr) return "";
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return String(dateStr);
      return d.toLocaleDateString("es-DO", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true
      });
    } catch {
      return String(dateStr);
    }
  };

  return (
    <div className="space-y-6 relative">
      {toast && (
        <div
          style={{
            position: 'fixed',
            top: '24px',
            right: '24px',
            zIndex: 99999,
            width: 'min(380px, calc(100vw - 32px))',
            minWidth: '280px',
            whiteSpace: 'normal',
            wordBreak: 'normal',
            overflowWrap: 'break-word'
          }}
          className={`p-4 rounded-xl shadow-2xl font-mono text-xs flex items-start gap-3 border backdrop-blur-md transition-all animate-in fade-in slide-in-from-top-3 ${
            toast.type === "error"
              ? "bg-rose-950/95 border-rose-500 text-rose-100 shadow-rose-950/50"
              : toast.type === "warning"
              ? "bg-amber-950/95 border-amber-500 text-amber-100 shadow-amber-950/50"
              : toast.type === "info"
              ? "bg-[#081e36]/95 border-cyan-500/80 text-cyan-100 shadow-cyan-950/60"
              : "bg-emerald-950/95 border-emerald-500 text-emerald-100 shadow-emerald-950/50"
          }`}
        >
          {toast.type === "error" ? (
            <AlertTriangle className="w-5 h-5 shrink-0 text-rose-400 mt-0.5" />
          ) : toast.type === "warning" ? (
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
          ) : toast.type === "info" ? (
            <Info className="w-5 h-5 shrink-0 text-cyan-400 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-400 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <span className="font-bold block text-xs uppercase tracking-wider mb-1 font-mono text-foreground">
              {toast.title || (toast.type === "error" ? "Error u Operación" : toast.type === "warning" ? "Aviso de Operación" : toast.type === "info" ? "Información" : "Confirmación")}
            </span>
            <span className="leading-relaxed font-sans text-xs block text-foreground-secondary">{toast.text}</span>
            {toast.subtext && (
              <span className="leading-relaxed font-sans text-[11px] block text-cyan-300 mt-2 font-medium bg-cyan-950/50 border border-cyan-500/30 px-2.5 py-1 rounded-lg">
                {toast.subtext}
              </span>
            )}
          </div>
          <button
            onClick={() => setToast(null)}
            className="text-foreground-muted hover:text-foreground p-1 rounded-lg transition-colors ml-1 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {/* Top Header Banner */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2 flex-wrap font-mono">
            <button
              onClick={handleBackClick}
              className="text-xs text-foreground-muted hover:text-foreground flex items-center gap-1 uppercase tracking-wider font-semibold mr-2 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> VOLVER
            </button>
            <span className="text-xs text-foreground-muted uppercase tracking-widest font-bold">
              DETALLE DE ORDEN
            </span>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-3xl md:text-4xl font-extrabold text-foreground font-mono tracking-tight">
              {order.codigo_orden}
            </h1>
            <span
              style={
                order.prioridad_color
                  ? {
                      backgroundColor: `${order.prioridad_color}20`,
                      borderColor: `${order.prioridad_color}40`,
                      color: order.prioridad_color
                    }
                  : undefined
              }
              className="px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-400 text-[10px] uppercase font-bold border border-rose-500/30 font-mono"
            >
              {order.prioridad_nombre || "NORMAL"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {Number(order.estado_orden_id) === 1 && (
            <button
              onClick={() => handleTransitionState(5)}
              disabled={loadingStateChange}
              className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground hover:bg-primary-hover rounded-xl transition-all font-mono text-xs font-extrabold uppercase tracking-wider border-t border-primary/30 shadow-lg shadow-primary/20 disabled:opacity-50 cursor-pointer"
            >
              {loadingStateChange ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wrench className="w-4 h-4" />
              )}
              INICIAR REPARACIÓN
            </button>
          )}
          {Number(order.estado_orden_id) === 2 && (
            <button
              onClick={() => handleTransitionState(5, "Reparación reanudada")}
              disabled={loadingStateChange}
              className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground hover:bg-primary-hover rounded-xl transition-all font-mono text-xs font-extrabold uppercase tracking-wider border-t border-primary/30 shadow-lg shadow-primary/20 disabled:opacity-50 cursor-pointer"
              title="Reanudar reparación de la orden"
            >
              {loadingStateChange ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              REANUDAR REPARACIÓN
            </button>
          )}
          {Number(order.estado_orden_id) === 5 && (
            <>
              <button
                onClick={() => {
                  setHoldReason("");
                  setHoldModalError(null);
                  setHoldModalOpen(true);
                }}
                disabled={loadingStateChange}
                className="flex items-center gap-2 px-4 py-2 bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 rounded-xl transition-all font-mono text-xs font-extrabold uppercase tracking-wider shadow-lg shadow-amber-500/10 cursor-pointer disabled:opacity-50"
                title="Pausar la orden y poner en HOLD indicando motivo obligatorio"
              >
                <Pause className="w-4 h-4" />
                PONER EN HOLD
              </button>
              <button
                onClick={() => handleTransitionState(7)}
                disabled={loadingStateChange || hasIncompleteServices || hasZeroBillableScope}
                className="flex items-center gap-2 px-4 py-2 bg-sky-500 text-white hover:bg-sky-600 rounded-xl transition-all font-mono text-xs font-extrabold uppercase tracking-wider shadow-lg shadow-sky-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title={
                  hasZeroBillableScope
                    ? "Orden sin conceptos ejecutados ni facturables tras ajustes comerciales"
                    : hasIncompleteServices
                      ? `No se puede marcar lista para entrega: hay ${incompleteServices.length} servicio(s) pendiente(s).`
                      : "Marcar orden lista para entrega"
                }
              >
                {loadingStateChange ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Truck className="w-4 h-4" />
                )}
                MARCAR LISTA PARA ENTREGA
              </button>
            </>
          )}
          {Number(order.estado_orden_id) === 7 && (
            <>
              {permissions.puede_reabrir === true && (
                <button
                  onClick={() => {
                    setReopenReason("");
                    setReopenSelectedServiceId("");
                    setReopenModalError(null);
                    setReopenModalOpen(true);
                  }}
                  disabled={loadingStateChange}
                  className="flex items-center gap-2 px-4 py-2 bg-amber-500 text-slate-950 hover:bg-amber-600 rounded-xl transition-all font-mono text-xs font-extrabold uppercase tracking-wider shadow-lg shadow-amber-500/20 disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  REABRIR REPARACIÓN
                </button>
              )}
              {permissions.puede_cerrar === true && (
                <button
                  onClick={() => handleTransitionState(8)}
                  disabled={loadingStateChange || hasIncompleteServices || hasZeroBillableNow}
                  className="flex items-center gap-2 px-4 py-2 bg-emerald-500 text-white hover:bg-emerald-600 rounded-xl transition-all font-mono text-xs font-extrabold uppercase tracking-wider shadow-lg shadow-emerald-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  title={
                    hasZeroBillableNow
                      ? "Bloqueado: no existen conceptos ejecutados o consumidos facturables"
                      : hasIncompleteServices
                        ? `La orden tiene ${incompleteServices.length} servicio(s) pendiente(s). Reabre la reparación y complétalo antes de entregar.`
                        : "Entregar orden al cliente"
                  }
                >
                  {loadingStateChange ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  ENTREGAR A CLIENTE
                </button>
              )}
              {(Boolean(order.facturado) || Boolean(order.factura_id) || Boolean(order.codigo_factura)) && (
                <span className="px-3 py-2 bg-purple-500/15 border border-purple-500/30 text-purple-400 font-mono text-xs rounded-xl font-bold uppercase tracking-wider flex items-center gap-1.5">
                  <Receipt className="w-4 h-4" />
                  FACTURADA {order.codigo_factura || order.numero_factura ? `• ${order.codigo_factura || order.numero_factura}` : ""}
                </span>
              )}
              {(Boolean(order.facturado) || Boolean(order.factura_id)) && (
                <Link
                  href={order.factura_id ? `/billing/invoices?invoice_id=${order.factura_id}` : "/billing/invoices"}
                  className="flex items-center gap-1.5 px-3 py-2 bg-surface hover:bg-hover border border-border text-foreground rounded-xl font-mono text-xs font-bold uppercase tracking-wider transition-all"
                >
                  <Receipt className="w-3.5 h-3.5 text-primary" />
                  VER FACTURA
                </Link>
              )}
            </>
          )}
          {Number(order.estado_orden_id) === 8 && (
            <>
              <span className="px-3 py-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-mono text-xs rounded-xl font-bold uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                ORDEN ENTREGADA
              </span>
              {(Boolean(order.facturado) || Boolean(order.factura_id) || Boolean(order.codigo_factura)) && (
                <span className="px-3 py-2 bg-purple-500/15 border border-purple-500/30 text-purple-400 font-mono text-xs rounded-xl font-bold uppercase tracking-wider flex items-center gap-1.5">
                  <Receipt className="w-4 h-4" />
                  FACTURADA {order.codigo_factura || order.numero_factura ? `• ${order.codigo_factura || order.numero_factura}` : ""}
                </span>
              )}
              {(Boolean(order.facturado) || Boolean(order.factura_id)) && (
                <Link
                  href={order.factura_id ? `/billing/invoices?invoice_id=${order.factura_id}` : "/billing/invoices"}
                  className="flex items-center gap-1.5 px-3 py-2 bg-surface hover:bg-hover border border-border text-foreground rounded-xl font-mono text-xs font-bold uppercase tracking-wider transition-all"
                >
                  <Receipt className="w-3.5 h-3.5 text-primary" />
                  VER FACTURA
                </Link>
              )}
            </>
          )}


          {Number(order.estado_orden_id) !== 7 && Number(order.estado_orden_id) !== 8 && permissions.puede_editar === true && (
            <button
              onClick={() => setStatusModalOpen(true)}
              className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-xl hover:bg-primary-hover transition-all font-mono text-xs font-bold uppercase tracking-wider border-t border-primary/30 shadow-lg shadow-primary/20 cursor-pointer"
            >
              <Edit className="w-4 h-4" />
              EDITAR OT
            </button>
          )}

          {/* Botón Reenviar Notificación por SMS */}
          <button
            type="button"
            onClick={handleSendStatusNotification}
            disabled={isSendingStatus}
            className="flex items-center gap-2 px-3.5 py-2 bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 hover:text-sky-300 rounded-xl border border-sky-500/40 transition-all font-mono text-xs font-bold uppercase tracking-wider cursor-pointer shadow-lg shadow-sky-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
            title="Reenviar notificación SMS al cliente"
          >
            {isSendingStatus ? (
              <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
            ) : (
              <MessageSquare className="w-4 h-4 text-sky-400" />
            )}
            {isSendingStatus ? "Enviando..." : "Reenviar Notificación"}
          </button>

          {permissions.puede_eliminar && (
            <button
              onClick={() => {
                setDeleteReason("");
                setDeleteError(null);
                setDeleteModalOpen(true);
              }}
              className="flex items-center gap-2 px-3.5 py-2 bg-rose-500/10 text-rose-400 hover:bg-rose-600 hover:text-white rounded-xl border border-rose-500/30 transition-all font-mono text-xs font-bold uppercase tracking-wider cursor-pointer shadow-lg shadow-rose-500/10"
              title="Eliminar orden de trabajo permanentemente con evidencia histórica"
            >
              <Trash2 className="w-4 h-4" />
              ELIMINAR ORDEN
            </button>
          )}
        </div>
      </div>

      {/* Progress Pipeline Stepper */}
      <div className="bg-card border border-border rounded-xl p-6 shadow-sm">
        <div className="flex justify-between items-center relative">
          {/* Background Track */}
          <div className="absolute left-[12%] right-[12%] top-1/2 h-1 bg-border -z-0 -translate-y-1/2">
            {/* Active Progress Fill */}
            <div
              className="h-full bg-emerald-500 transition-all duration-500 rounded-full"
              style={{
                width: `${Math.min(100, Math.max(0, ((currentStepIndex - 1) / (PIPELINE_STEPS.length - 1)) * 100))}%`
              }}
            />
          </div>

          {PIPELINE_STEPS.map((step) => {
            const isCompleted = step.stepIndex < currentStepIndex;
            const isActive = step.stepIndex === currentStepIndex || (isOrderHold && step.stepIndex === 2);
            const isHoldThisStep = isOrderHold && step.stepIndex === 2;

            // Step icon: Completed steps always display Check (✓). Hold displays Pause. Active/pending show step icon.
            let StepIcon = step.icon;
            if (isHoldThisStep) {
              StepIcon = Pause;
            } else if (isCompleted) {
              StepIcon = Check;
            } else {
              StepIcon = step.icon;
            }

            const activeStepColor = getPipelineActiveColor(step);
            const stepLabel = getPipelineLabel(step);

            return (
              <div key={step.stepIndex} className="flex flex-col items-center gap-2 relative z-10 w-1/6">
                <div
                  style={
                    isActive
                      ? {
                          backgroundColor: activeStepColor,
                          color: "#ffffff",
                          boxShadow: `0 0 16px ${activeStepColor}80`
                        }
                      : isCompleted
                      ? {
                          backgroundColor: "#10b981",
                          color: "#ffffff"
                        }
                      : undefined
                  }
                  className={`flex items-center justify-center transition-all ${
                    isActive
                      ? "w-10 h-10 rounded-full border-2 border-card"
                      : isCompleted
                      ? "w-8 h-8 rounded-full border-2 border-card"
                      : "w-8 h-8 rounded-full bg-surface-subtle text-foreground-muted border border-border"
                  }`}
                >
                  <StepIcon className={isActive ? "w-5 h-5" : "w-4 h-4"} />
                </div>
                <span
                  style={isActive ? { color: activeStepColor } : undefined}
                  className={`font-mono text-[10px] tracking-wider uppercase text-center transition-colors ${
                    isActive
                      ? "font-extrabold"
                      : isCompleted
                      ? "text-foreground-secondary font-semibold"
                      : "text-foreground-muted"
                  }`}
                >
                  {stepLabel}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="border-b border-border flex gap-2 overflow-x-auto custom-scrollbar pb-1">
        <button
          onClick={() => setActiveTab("resumen")}
          className={`px-6 py-3 font-mono text-xs uppercase tracking-wider whitespace-nowrap transition-all border-b-2 ${
            activeTab === "resumen"
              ? "text-primary border-primary font-bold bg-primary/10 rounded-t-lg"
              : "text-foreground-muted border-transparent hover:text-foreground"
          }`}
        >
          RESUMEN
        </button>
        <button
          onClick={() => setActiveTab("servicios")}
          className={`px-6 py-3 font-mono text-xs uppercase tracking-wider whitespace-nowrap transition-all border-b-2 ${
            activeTab === "servicios"
              ? "text-primary border-primary font-bold bg-primary/10 rounded-t-lg"
              : "text-foreground-muted border-transparent hover:text-foreground"
          }`}
        >
          SERVICIOS ({totalServiciosYRepuestos})
        </button>
        <button
          onClick={() => setActiveTab("historial")}
          className={`px-6 py-3 font-mono text-xs uppercase tracking-wider whitespace-nowrap transition-all border-b-2 ${
            activeTab === "historial"
              ? "text-primary border-primary font-bold bg-primary/10 rounded-t-lg"
              : "text-foreground-muted border-transparent hover:text-foreground"
          }`}
        >
          HISTORIAL ({order.historial?.length || 0})
        </button>
      </div>

      {/* Main Content Area */}
      {activeTab === "resumen" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Main Column (8/12 width) */}
          <div className="lg:col-span-8 flex flex-col gap-6">
            {/* Bento Row: Columna 1 (50%) = CLIENTE + EQUIPO (BICICLETA) juntos en el mismo recuadro; Columna 2 (50%) = SEGUIMIENTO DEL CLIENTE */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Recuadro Unificado 50%: CLIENTE y EQUIPO (BICICLETA) uno debajo de otro */}
              <div className="bg-card border border-border p-5 rounded-xl hover:border-primary/40 transition-colors flex flex-col justify-between shadow-sm h-full">
                <div className="space-y-4">
                  {/* Bloque Superior: CLIENTE */}
                  <div>
                    <div className="flex items-center justify-between mb-3 pb-2 border-b border-border">
                      <div className="flex items-center gap-2 min-w-0">
                        <User className="w-4 h-4 text-primary shrink-0" />
                        <h3 className="font-mono text-xs font-bold text-foreground-secondary uppercase tracking-widest truncate">
                          CLIENTE
                        </h3>
                      </div>
                      <span className="text-[10px] text-primary font-mono font-semibold shrink-0">
                        Socio Activo
                      </span>
                    </div>

                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-lg bg-surface-subtle border border-border flex items-center justify-center text-primary shrink-0 font-mono text-base font-bold shadow-inner">
                        {order.cliente_nombre ? order.cliente_nombre.substring(0, 2).toUpperCase() : "CL"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground text-sm sm:text-base font-sans truncate">
                          {order.cliente_nombre}
                        </div>
                        <div className="text-xs text-foreground-muted font-mono mt-0.5 truncate">
                          {order.cliente_telefono || "Sin teléfono registrado"}
                        </div>
                        {order.cliente_email && (
                          <div className="text-[11px] text-foreground-muted font-mono mt-0.5 truncate">
                            {order.cliente_email}
                          </div>
                        )}
                        {order.cliente_direccion && (
                          <div className="text-[11px] text-foreground-muted font-sans mt-0.5 truncate">
                            {order.cliente_direccion}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Separador entre Cliente y Equipo */}
                  <div className="border-t border-border pt-3">
                    {/* Bloque Inferior: EQUIPO (BICICLETA) */}
                    <div className="flex items-center justify-between mb-3 pb-2 border-b border-border">
                      <div className="flex items-center gap-2 min-w-0">
                        <Bike className="w-4 h-4 text-primary shrink-0" />
                        <h3 className="font-mono text-xs font-bold text-foreground-secondary uppercase tracking-widest truncate">
                          EQUIPO (BICICLETA)
                        </h3>
                      </div>
                    </div>

                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-lg bg-surface-subtle border border-border flex items-center justify-center text-primary shrink-0 shadow-inner">
                        <Bike className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-foreground text-sm sm:text-base font-sans truncate">
                          {order.bicicleta_marca} {order.bicicleta_modelo}
                        </div>
                        <div className="text-xs text-foreground-muted font-mono mt-0.5 truncate">
                          {order.bicicleta_ano || "N/A"} • {order.tipo_bicicleta || "Bicicleta"} • {order.bicicleta_color || "Color Estándar"}
                        </div>
                        <div className="text-[11px] text-foreground-muted font-mono mt-0.5 uppercase tracking-wider truncate">
                          SN: {order.bicicleta_serie || "N/A"}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Recuadro Derecho 50%: SEGUIMIENTO DEL CLIENTE */}
              <div className="bg-card border border-border p-5 rounded-xl hover:border-primary/40 transition-colors relative flex flex-col justify-between shadow-sm h-full">
                <div>
                  {/* Header */}
                  <div className="flex items-center justify-between mb-4 pb-2 border-b border-border">
                    <div className="flex items-center gap-2 min-w-0">
                      <QrCode className="w-4 h-4 text-primary shrink-0" />
                      <h3 className="font-mono text-xs font-bold text-foreground-secondary uppercase tracking-widest truncate">
                        SEGUIMIENTO DEL CLIENTE
                      </h3>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {trackingData ? (
                        <span
                          className={`text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full border ${
                            trackingData.activo
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                              : "bg-rose-500/10 text-rose-400 border-rose-500/30"
                          }`}
                        >
                          {trackingData.activo ? "Activo" : "Inactivo"}
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-foreground-muted">
                          {loadingTracking ? "Cargando..." : "Sin registrar"}
                        </span>
                      )}

                      {/* Secondary Actions ⋯ menu */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setSecondaryTrackingMenuOpen((prev) => !prev)}
                          className="p-1 rounded text-foreground-muted hover:text-foreground hover:bg-hover transition-colors"
                          title="Opciones secundarias de seguimiento"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {secondaryTrackingMenuOpen && (
                          <div
                            className="absolute right-0 top-7 z-20 w-48 bg-popover border border-border rounded-xl shadow-2xl p-1.5 space-y-1 text-xs font-mono"
                            onMouseLeave={() => setSecondaryTrackingMenuOpen(false)}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSecondaryTrackingMenuOpen(false);
                                handleRegenerateTracking();
                              }}
                              disabled={trackingActionLoading}
                              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-foreground-secondary hover:text-amber-400 hover:bg-hover transition-colors text-left"
                            >
                              <RotateCcw className={`w-3.5 h-3.5 ${trackingActionLoading ? "animate-spin" : ""}`} />
                              <span>Regenerar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSecondaryTrackingMenuOpen(false);
                                handleToggleTrackingStatus();
                              }}
                              disabled={trackingActionLoading}
                              className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg transition-colors text-left font-semibold ${
                                trackingData?.activo
                                  ? "text-rose-400 hover:text-rose-300 hover:bg-rose-500/10"
                                  : "text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10"
                              }`}
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{trackingData?.activo ? "Desactivar" : "Activar"}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Body: QR visible directamente o Inactivo */}
                  {trackingData?.activo ? (
                    <div className="flex items-center gap-4 py-2">
                      {/* Direct QR Display */}
                      <div className="p-2 bg-white rounded-xl shadow-md border border-border shrink-0">
                        {trackingData.qrDataUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={trackingData.qrDataUrl}
                            alt="QR Seguimiento"
                            className="w-24 h-24 sm:w-28 sm:h-28 object-contain cursor-pointer"
                            onClick={() => setShowQrModal(true)}
                            title="Clic para ampliar código QR"
                          />
                        ) : (
                          <div className="w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center text-[10px] text-foreground-muted font-mono">
                            Cargando QR...
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="text-xs font-mono font-bold text-emerald-400 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                          <span>Portal en vivo</span>
                        </div>
                        <p className="text-xs text-foreground-secondary font-sans leading-relaxed">
                          El cliente puede escanear el QR o acceder con su enlace directo en tiempo real sin credenciales.
                        </p>
                        <div className="text-[11px] font-mono text-foreground-muted truncate pt-0.5" title={trackingData.publicUrl}>
                          Enlace: <span className="text-primary font-semibold select-all">{trackingData.publicUrl || "Cargando..."}</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-4 py-3">
                      {trackingData?.qrDataUrl ? (
                        <div className="p-2 bg-surface-subtle rounded-xl border border-border shrink-0 opacity-30 grayscale">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={trackingData.qrDataUrl}
                            alt="QR Inactivo"
                            className="w-24 h-24 sm:w-28 sm:h-28 object-contain"
                          />
                        </div>
                      ) : (
                        <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl bg-surface-subtle border border-border flex items-center justify-center shrink-0 text-foreground-muted">
                          <QrCode className="w-10 h-10 opacity-40" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="text-xs font-mono font-bold text-rose-400 uppercase tracking-wide flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-rose-400" />
                          INACTIVO
                        </div>
                        <p className="text-xs text-foreground-muted font-sans leading-relaxed">
                          El enlace público está deshabilitado. No responderá hasta ser activado nuevamente.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Primary Action Buttons */}
                {trackingData?.activo ? (
                  <div className="grid grid-cols-2 gap-3 pt-4 font-mono text-xs">
                    <button
                      type="button"
                      onClick={handleCopyTrackingLink}
                      disabled={trackingActionLoading}
                      className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-surface-subtle border border-border hover:border-primary/40 text-foreground transition-all active:scale-95 cursor-pointer font-medium"
                      title="Copiar enlace público de seguimiento"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span className="text-emerald-400 font-semibold truncate">Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4 text-primary shrink-0" />
                          <span className="truncate">Copiar</span>
                        </>
                      )}
                    </button>

                    <a
                      href={trackingData.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground font-semibold transition-all active:scale-95 shadow-sm shadow-primary/20"
                      title="Abrir portal público en nueva pestaña"
                    >
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <span className="truncate">Abrir</span>
                    </a>
                  </div>
                ) : (
                  <div className="pt-4">
                    <button
                      type="button"
                      onClick={handleToggleTrackingStatus}
                      disabled={trackingActionLoading}
                      className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-xs font-bold transition-all shadow-md shadow-emerald-600/20 active:scale-95 cursor-pointer disabled:opacity-50"
                    >
                      {trackingActionLoading ? <RotateCcw className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                      <span>ACTIVAR SEGUIMIENTO</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Row 2: Technical Diagnostic Panel */}
            <div className="bg-card border border-border p-4 rounded-xl space-y-3 shadow-sm">
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <h3 className="font-mono text-xs font-bold text-foreground-secondary uppercase tracking-widest">
                  DIAGNÓSTICO
                </h3>
                <FileText className="w-4 h-4 text-foreground-muted" />
              </div>
              <p className="text-xs text-foreground-secondary leading-relaxed font-sans">
                {order.descripcion_cliente || order.diagnostico_inicial || order.motivo_ingreso || "Sin diagnóstico registrado."}
              </p>

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-foreground-secondary font-semibold uppercase text-[11px]">Progreso de Reparación</span>
                  <span className="text-primary font-bold text-[11px]">
                    {repairProgressPercent % 1 === 0 ? Math.round(repairProgressPercent) : repairProgressPercent.toFixed(1)}% COMPLETADO
                  </span>
                </div>
                {/* Segmented Progress Bar */}
                <div className="h-2.5 w-full bg-surface-subtle border border-border rounded overflow-hidden relative">
                  <div
                    className="h-full bg-primary relative transition-all duration-500"
                    style={{ width: `${repairProgressPercent}%` }}
                  >
                    <div
                      className="absolute inset-0"
                      style={{
                        backgroundImage:
                          "repeating-linear-gradient(to right, transparent, transparent 10px, rgba(0,0,0,0.2) 10px, rgba(0,0,0,0.2) 12px)"
                      }}
                    ></div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-0.5 text-xs font-mono text-foreground-muted">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-primary" />
                  <span>Tiempo transcurrido total: <strong aria-live="polite" className="text-foreground">{horasRegistradasText}</strong></span>
                </div>
              </div>

              {/* Motivo de Hold (visible exclusivamente cuando la OT se encuentra actualmente en estado HOLD) */}
              {isHold && latestHoldEvent?.comentario && (
                <div
                  style={{
                    backgroundColor: `${order.estado_color || order.color_estado || "#3B82F6"}10`,
                    borderColor: `${order.estado_color || order.color_estado || "#3B82F6"}30`
                  }}
                  className="mt-2.5 p-3 rounded-lg border flex flex-col gap-1.5 font-mono text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Pause
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: order.estado_color || order.color_estado || "#3B82F6" }}
                    />
                    <span className="font-bold uppercase tracking-wider text-foreground text-[11px]">
                      MOTIVO DE HOLD
                    </span>
                  </div>
                  <p className="text-xs font-sans text-foreground-secondary font-medium leading-relaxed pl-5">
                    {latestHoldEvent.comentario}
                  </p>
                  {(latestHoldEvent.fecha || latestHoldEvent.usuario_nombre) && (
                    <div className="text-[10px] text-foreground-muted pl-5 flex flex-wrap items-center gap-1.5 font-sans">
                      <span>Puesto en Hold:</span>
                      <span className="text-foreground-secondary font-mono">
                        {formatHoldDate(latestHoldEvent.fecha)}
                      </span>
                      {latestHoldEvent.usuario_nombre && (
                        <>
                          <span className="text-foreground-muted">·</span>
                          <span className="text-foreground-secondary font-semibold">
                            {latestHoldEvent.usuario_nombre}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
              {order?.tiempo_total_confiable === false && (
                <div className="mt-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-400 flex items-start gap-2 max-w-xl font-mono text-[11px] leading-relaxed">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block uppercase tracking-wider mb-0.5">Inconsistencia de Sesiones Detectada</span>
                    <span className="text-foreground-secondary">Hay múltiples temporizadores activos simultáneamente para el mismo servicio (IDs: {JSON.stringify(order?.servicios_con_sesiones_duplicadas)}). Se ha congelado el cálculo del tiempo en vivo para evitar valores erróneos.</span>
                  </div>
                </div>
              )}
            </div>

            {/* Quoted Order Comparative Commercial Scope & Supervised Adjustments */}
            {Boolean(order?.origen_cotizacion_id) && (
              <WorkOrderCommercialScopeSection
                ordenId={ordenId}
                order={order}
                onAdjusted={refreshSilently}
                onNotify={(type, msg) => {
                  if (type === "error") showErrorToast(msg);
                  else if (type === "info") showInfoToast(msg);
                  else showSuccessToast(msg);
                }}
              />
            )}

            {/* Row 3: Financial Summary Table */}
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
              <div className="p-5 border-b border-border flex items-center justify-between bg-surface-subtle">
                <h3 className="font-mono text-xs font-bold text-foreground uppercase tracking-widest">
                  RESUMEN FINANCIERO
                </h3>
                <DollarSign className="w-4 h-4 text-primary" />
              </div>

              <table className="w-full text-left border-collapse font-mono text-xs">
                <thead>
                  <tr className="bg-surface-subtle border-b border-border text-foreground-muted font-semibold uppercase">
                    <th className="py-3 px-5">CONCEPTO / DETALLE</th>
                    <th className="py-3 px-5 text-right">CANT</th>
                    <th className="py-3 px-5 text-right">PRECIO UNIT.</th>
                    <th className="py-3 px-5 text-right">TOTAL (RD$)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {servicesList.length === 0 && productsList.length === 0 ? (
                    <tr className="bg-card">
                      <td colSpan={4} className="py-6 text-center text-foreground-muted font-mono">
                        No hay servicios ni productos registrados en esta orden.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {/* GROUP 1: SERVICIOS */}
                      <tr className="bg-surface-subtle border-t border-border">
                        <td colSpan={4} className="py-2.5 px-5 font-bold text-primary text-[11px] uppercase tracking-wider">
                          SERVICIOS
                        </td>
                      </tr>
                      {servicesList.length === 0 ? (
                        <tr className="bg-card">
                          <td colSpan={4} className="py-2 px-5 text-foreground-muted italic">
                            Sin servicios registrados
                          </td>
                        </tr>
                      ) : (
                        servicesList.map((s, idx) => {
                          const techNote = (s.observacion_tecnica || s.observaciones || "").trim();
                          return (
                            <tr key={`s-${idx}`} className={`bg-card hover:bg-hover transition-colors ${s.excluida_alcance ? "opacity-60 bg-rose-500/5" : ""}`}>
                              <td className="py-2.5 px-5 pl-7">
                                <div className="font-medium text-foreground flex items-center gap-2 flex-wrap">
                                  <span className={s.excluida_alcance ? "line-through text-foreground-muted" : ""}>
                                    {s.descripcion || s.tipo_servicio_nombre || "Servicio de Taller"}
                                  </span>
                                  {s.excluida_alcance && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 border border-rose-500/30 text-[9px] font-bold uppercase">
                                      Excluido
                                    </span>
                                  )}
                                </div>
                                {techNote ? (
                                  <div className="text-[11px] text-foreground-muted font-sans mt-0.5">
                                    <span className="text-primary font-semibold">Nota técnica:</span> {techNote}
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-2.5 px-5 text-right text-foreground-muted">{s.cantidad}</td>
                              <td className="py-2.5 px-5 text-right text-foreground-muted">
                                RD$ {(Number(s.precio_unitario) || 0).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="py-2.5 px-5 text-right font-semibold text-foreground">
                                RD$ {(Number(s.subtotal) || 0).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                            </tr>
                          );
                        })
                      )}

                      {/* GROUP 2: PRODUCTOS / REPUESTOS */}
                      <tr className="bg-surface-subtle border-t border-border">
                        <td colSpan={4} className="py-2.5 px-5 font-bold text-cyan-500 dark:text-cyan-400 text-[11px] uppercase tracking-wider">
                          PRODUCTOS / REPUESTOS
                        </td>
                      </tr>
                      {productsList.length === 0 ? (
                        <tr className="bg-card">
                          <td colSpan={4} className="py-2 px-5 text-foreground-muted italic">
                            Sin productos registrados
                          </td>
                        </tr>
                      ) : (
                        productsList.map((p, idx) => (
                          <tr key={`p-${idx}`} className={`bg-card hover:bg-hover transition-colors ${p.excluida_alcance ? "opacity-60 bg-rose-500/5" : ""}`}>
                            <td className="py-2.5 px-5 font-medium text-foreground pl-7">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={p.excluida_alcance ? "line-through text-foreground-muted" : ""}>
                                  {p.producto_nombre || p.nombre || "Producto / Repuesto"}
                                </span>
                                {p.excluida_alcance && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 border border-rose-500/30 text-[9px] font-bold uppercase">
                                    Excluido
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-5 text-right text-foreground-muted">{p.cantidad}</td>
                            <td className="py-2.5 px-5 text-right text-foreground-muted">
                              RD$ {(Number(p.precio_unitario) || 0).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                            <td className="py-2.5 px-5 text-right font-semibold text-foreground">
                              RD$ {(Number(p.subtotal) || 0).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))
                      )}
                    </>
                  )}
                </tbody>
              </table>

              <div className="p-5 bg-surface-subtle border-t-2 border-border flex justify-between items-center font-mono text-xs">
                <span className="text-base font-bold text-primary uppercase tracking-wider">TOTAL GENERAL:</span>
                <span className="text-xl font-extrabold text-primary">
                  RD$ {totalEstimado.toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* Right Sidebar Column (4/12 width) */}
          <div className="lg:col-span-4 flex flex-col gap-6">
            {/* Assigned Mechanic Card (Singular: MECÁNICO RESPONSABLE per Section 5) */}
            <div className="bg-card border border-border p-5 rounded-xl space-y-3 shadow-sm">
              <div className="flex items-center gap-2 pb-2 border-b border-border">
                <Wrench className="w-4 h-4 text-primary" />
                <h3 className="font-mono text-xs font-bold text-foreground-secondary uppercase tracking-widest">
                  MECÁNICO RESPONSABLE
                </h3>
              </div>
              {order.mecanico_id || order.mecanico_nombre ? (
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-surface-subtle border border-border flex items-center justify-center font-mono font-bold text-xs text-primary shrink-0">
                    {order.mecanico?.iniciales || (order.mecanico_nombre ? order.mecanico_nombre.split(" ").map(n => n[0]).join("").substring(0,2).toUpperCase() : "MC")}
                  </div>
                  <div>
                    <div className="font-bold text-sm text-foreground font-sans">
                      {order.mecanico_nombre || order.mecanico?.nombre_completo}
                    </div>
                    <div className="text-[11px] text-foreground-muted font-mono">
                      {order.mecanico?.cargo_nombre || "Técnico de Taller"}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="text-xs text-amber-500 font-mono font-bold">
                    Sin asignar
                  </div>
                  <p className="text-[11px] text-foreground-muted font-sans leading-normal">
                    Se asignará al usuario que inicie la reparación.
                  </p>
                </div>
              )}
            </div>

            {/* Spare Parts Alert Card */}
            {order.alertas_repuestos && order.alertas_repuestos.length > 0 ? (
              order.alertas_repuestos.map((alertItem, idx) => (
                <div key={idx} className="bg-rose-500/10 border border-rose-500/30 p-5 rounded-xl relative overflow-hidden">
                  <div className="absolute top-0 left-0 w-1 h-full bg-rose-500"></div>
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400" />
                    <h3 className="font-mono text-xs font-bold text-rose-400 uppercase tracking-wider">
                      ALERTA DE REPUESTO
                    </h3>
                  </div>
                  <p className="text-xs text-foreground-secondary leading-relaxed font-sans">
                    El producto {alertItem.producto_nombre} (SKU: {alertItem.producto_sku}) presenta un nivel crítico de stock ({alertItem.stock_actual} en inventario, mínimo {alertItem.stock_minimo}).
                  </p>
                </div>
              ))
            ) : (
              <div className="bg-card border border-border p-5 rounded-xl flex items-center gap-3 shadow-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <h3 className="font-mono text-xs font-bold text-foreground-secondary uppercase tracking-wider">
                    ESTADO DE REPUESTOS
                  </h3>
                  <p className="text-xs text-foreground-muted font-sans mt-0.5">
                    Sin alertas de repuestos ni faltantes de stock.
                  </p>
                </div>
              </div>
            )}

            {/* Recommended Actions Card */}
            <div className="bg-card border border-border p-5 rounded-xl space-y-4 shadow-sm">
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <h3 className="font-mono text-xs font-bold text-foreground-secondary uppercase tracking-widest">
                  ACCIONES SUGERIDAS
                </h3>
                <span className="text-[10px] text-foreground-muted font-mono bg-surface-subtle px-2 py-0.5 rounded border border-border">
                  Sugerencias
                </span>
              </div>
              <p className="text-[11px] text-foreground-muted font-sans">
                Recomendaciones operativas calculadas automáticamente según el estado de la orden y sus servicios.
              </p>

              <div className="flex flex-col gap-2.5">
                {nextTasks.map((task) => (
                  <label
                    key={task.id}
                    className="flex items-start gap-3 p-3 bg-surface-subtle border border-border rounded-lg cursor-pointer hover:border-primary/40 transition-colors select-none"
                  >
                    <input
                      type="checkbox"
                      checked={task.done}
                      onChange={() => toggleTask(task.id)}
                      className="mt-0.5 rounded border-border bg-input text-primary focus:ring-0"
                    />
                    <span
                      className={`text-xs ${
                        task.done ? "line-through text-foreground-muted font-mono" : "text-foreground font-sans"
                      }`}
                    >
                      {task.text}
                    </span>
                  </label>
                ))}
              </div>

              {showAddTaskInput ? (
                <form onSubmit={handleAddTask} className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={newTaskInput}
                    onChange={(e) => setNewTaskInput(e.target.value)}
                    placeholder="Escribe una nueva tarea..."
                    className="w-full p-2 bg-input border border-border rounded-lg text-xs text-foreground focus:border-primary outline-none"
                    autoFocus
                  />
                  <div className="flex justify-end gap-2 text-xs font-mono">
                    <button
                      type="button"
                      onClick={() => setShowAddTaskInput(false)}
                      className="px-3 py-1 text-foreground-muted hover:text-foreground"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="px-3 py-1 bg-primary text-primary-foreground font-bold rounded-lg hover:bg-primary-hover"
                    >
                      Agregar
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  onClick={() => setShowAddTaskInput(true)}
                  className="w-full py-2 border border-border rounded-lg font-mono text-xs font-bold text-foreground-secondary hover:bg-hover hover:text-foreground transition-colors flex items-center justify-center gap-2 uppercase tracking-wider"
                >
                  <Plus className="w-4 h-4 text-foreground-muted" />
                  AGREGAR TAREA
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Services Tab */}
      {activeTab === "servicios" && (
        <WorkOrderServicesView ordenId={ordenId} services={order.servicios || []} onRefresh={refreshSilently} order={order} permissions={permissions} />
      )}

      {/* History Tab */}
      {activeTab === "historial" && <WorkOrderHistoryView history={order.historial || []} />}

      {/* Comprehensive Edit Work Order Modal */}
      <EditWorkOrderModal
        isOpen={statusModalOpen}
        ordenId={ordenId}
        onClose={() => setStatusModalOpen(false)}
        onSuccess={() => {
          showSuccessToast("Orden de trabajo actualizada correctamente.");
          fetchOrderDetail(true);
        }}
      />

      {/* DEDICATED REOPEN REPAIR MODAL */}
      {reopenModalOpen && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reopen-repair-modal-title"
        >
          <div
            className="fixed inset-0"
            onClick={() => {
              if (!submittingReopen) {
                setReopenModalOpen(false);
                setReopenModalError(null);
              }
            }}
          />
          <div className="relative z-10 w-full max-w-lg bg-card border border-amber-500/40 rounded-2xl shadow-2xl overflow-hidden font-sans text-foreground animate-in fade-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="p-5 border-b border-border bg-surface-subtle flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-amber-500/15 border border-amber-500/30 rounded-xl text-amber-500 dark:text-amber-400 shrink-0 mt-0.5">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="reopen-repair-modal-title" className="text-base font-bold text-foreground font-mono tracking-tight flex items-center gap-2">
                    REABRIR REPARACIÓN
                  </h3>
                  <p className="text-xs text-foreground-muted mt-1 leading-relaxed">
                    La orden volverá al estado En Reparación para permitir modificaciones en sus servicios y repuestos.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!submittingReopen) {
                    setReopenModalOpen(false);
                    setReopenModalError(null);
                  }
                }}
                className="p-1.5 text-foreground-muted hover:text-foreground hover:bg-hover rounded-lg transition-colors cursor-pointer"
                title="Cerrar modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Error Banner */}
            {reopenModalError && (
              <div className="mx-5 mt-5 p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-500 dark:text-rose-300 text-xs font-sans flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500 dark:text-rose-400" />
                <div className="space-y-0.5">
                  <span className="font-bold text-rose-600 dark:text-rose-200 block text-xs">Error al reabrir orden</span>
                  <span className="text-rose-600 dark:text-rose-300 text-xs block leading-relaxed">{reopenModalError}</span>
                </div>
              </div>
            )}

            {/* Modal Form */}
            <form onSubmit={handleConfirmReopen} className="p-5 space-y-4 text-xs font-sans">
              {/* Order State Transition Badges */}
              <div className="grid grid-cols-3 gap-2 p-3 bg-surface-subtle border border-border rounded-xl font-mono text-xs">
                <div>
                  <span className="text-[10px] text-foreground-muted uppercase tracking-wider block">Orden</span>
                  <span className="font-bold text-foreground">{order.codigo_orden}</span>
                </div>
                <div>
                  <span className="text-[10px] text-foreground-muted uppercase tracking-wider block">Estado Actual</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">Lista para Entrega</span>
                </div>
                <div>
                  <span className="text-[10px] text-foreground-muted uppercase tracking-wider block">Estado Destino</span>
                  <span className="font-semibold text-amber-600 dark:text-amber-400">En Reparación</span>
                </div>
              </div>

              {/* Services Contextual Condition */}
              {(() => {
                const activeServices = (order?.servicios || []).filter(s => s.activo !== false);
                const closedServices = activeServices.filter(s => {
                  const code = String(s.estado_servicio_codigo || s.estado_codigo || s.estado || "").toUpperCase();
                  return code === "COMPLETADO" || code === "FINALIZADO" || Number(s.estado_servicio_id) === 3;
                });

                if (activeServices.length === 0) {
                  return (
                    <div className="p-3.5 bg-sky-500/10 border border-sky-500/30 rounded-xl text-sky-700 dark:text-sky-200 text-xs flex items-start gap-2.5">
                      <Info className="w-4 h-4 text-sky-500 dark:text-sky-400 shrink-0 mt-0.5" />
                      <p className="leading-relaxed font-sans text-xs">
                        Esta orden no tiene servicios registrados. Al reabrirla podrás agregar servicios o repuestos desde la pestaña <strong>Servicios</strong>.
                      </p>
                    </div>
                  );
                }

                if (closedServices.length > 0) {
                  return (
                    <div className="space-y-1.5 font-mono text-xs">
                      <label className="block text-foreground-secondary font-semibold">
                        Servicio que también deseas reabrir (opcional)
                      </label>
                      <select
                        value={reopenSelectedServiceId}
                        onChange={(e) => setReopenSelectedServiceId(e.target.value)}
                        className="w-full p-2.5 bg-input border border-border rounded-xl text-foreground text-xs focus:outline-none focus:border-primary"
                      >
                        <option value="">-- Reabrir solo la orden (sin seleccionar servicio) --</option>
                        {closedServices.map((s, idx) => (
                          <option key={s.orden_servicio_id || s.servicio_id || idx} value={String(s.orden_servicio_id || s.servicio_id)}>
                            #{s.orden_servicio_id || s.servicio_id} - {s.tipo_servicio_nombre || s.descripcion_servicio || "Servicio"} ({s.mecanico_nombre || "Sin mecánico asignado"})
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                }

                return null;
              })()}

              {/* Motivo de reapertura (Obligatorio) */}
              <div className="space-y-1.5">
                <label className="block text-foreground font-semibold font-mono text-xs">
                  Motivo de reapertura <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={reopenReason}
                  onChange={(e) => {
                    setReopenReason(e.target.value);
                    if (reopenModalError) setReopenModalError(null);
                  }}
                  required
                  placeholder="Indica por qué es necesario reabrir esta orden…"
                  className="w-full p-3 bg-input border border-border rounded-xl text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-amber-500 text-xs resize-none font-sans"
                />
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => {
                    setReopenModalOpen(false);
                    setReopenModalError(null);
                  }}
                  disabled={submittingReopen}
                  className="px-4 py-2 bg-surface-subtle border border-border text-foreground-secondary rounded-xl hover:bg-hover transition-colors font-mono text-xs cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submittingReopen || !reopenReason.trim()}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl transition-all font-mono text-xs flex items-center gap-2 shadow-lg shadow-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {submittingReopen ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Reabriendo...
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-4 h-4" />
                      Confirmar reapertura
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* DEDICATED HOLD MODAL */}
      {holdModalOpen && typeof document !== "undefined" && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="hold-modal-title"
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submittingHold) {
              setHoldModalOpen(false);
              setHoldModalError(null);
            }
          }}
        >
          <div className="bg-card border border-amber-500/40 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-5 border-b border-border flex items-center justify-between bg-surface-subtle">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-500 dark:text-amber-400">
                  <Pause className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="hold-modal-title" className="text-base font-bold text-foreground font-mono tracking-tight">
                    Poner Orden en HOLD
                  </h3>
                  <span className="text-xs text-foreground-muted font-mono">
                    {order?.codigo_orden} {order?.codigo_recepcion ? `• Rec: ${order.codigo_recepcion}` : ""}
                  </span>
                </div>
              </div>
              <button
                onClick={() => {
                  if (!submittingHold) {
                    setHoldModalOpen(false);
                    setHoldModalError(null);
                  }
                }}
                disabled={submittingHold}
                className="p-1.5 text-foreground-muted hover:text-foreground hover:bg-hover rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
                title="Cerrar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleConfirmHold} className="p-6 space-y-4 overflow-y-auto custom-scrollbar">
              <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-foreground-secondary leading-relaxed font-sans text-xs">
                  <p className="font-bold text-amber-600 dark:text-amber-300 font-mono text-xs">Pausar Reparación de la Orden</p>
                  <p className="text-[11px] text-foreground-secondary">
                    Al poner la orden en HOLD, los servicios y adición de repuestos quedarán bloqueados hasta que la orden sea reanudada.
                  </p>
                </div>
              </div>

              {holdModalError && (
                <div className="p-3 bg-rose-500/15 border border-rose-500/40 rounded-xl flex items-center gap-2 text-rose-500 dark:text-rose-300 font-sans text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 dark:text-rose-400" />
                  <span>{holdModalError}</span>
                </div>
              )}

              <div className="space-y-2 font-mono text-xs">
                <label htmlFor="motivo_hold" className="block text-foreground font-semibold">
                  Motivo de Hold <span className="text-rose-500">*</span>
                </label>
                <textarea
                  id="motivo_hold"
                  rows={3}
                  value={holdReason}
                  onChange={(e) => {
                    setHoldReason(e.target.value);
                    if (holdModalError) setHoldModalError(null);
                  }}
                  disabled={submittingHold}
                  placeholder="Ej: Esperando disponibilidad del repuesto / Esperando autorización de presupuesto adicional del cliente..."
                  className="w-full bg-input border border-border focus:border-amber-500 rounded-xl px-3.5 py-2.5 text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-1 focus:ring-amber-500/50 resize-none text-xs transition-colors font-sans"
                />
                <div className="flex justify-between items-center text-[10px] text-foreground-muted">
                  <span>Mínimo 5 caracteres (Máx. 500)</span>
                  <span>{holdReason.trim().length} / 500</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => {
                    setHoldModalOpen(false);
                    setHoldModalError(null);
                  }}
                  disabled={submittingHold}
                  className="px-4 py-2 bg-surface-subtle border border-border text-foreground-secondary rounded-xl hover:bg-hover transition-colors font-mono text-xs cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submittingHold || holdReason.trim().length < 5}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl transition-all font-mono text-xs flex items-center gap-2 shadow-lg shadow-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {submittingHold ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Guardando...
                    </>
                  ) : (
                    <>
                      <Pause className="w-4 h-4" />
                      Poner en HOLD
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* DEDICATED DELETE WORK ORDER MODAL */}
      {deleteModalOpen && typeof document !== "undefined" && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-order-modal-title"
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 animate-in fade-in duration-200"
        >
          <div className="bg-card border border-rose-500/40 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-5 border-b border-border flex items-center justify-between bg-surface-subtle">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-500 dark:text-rose-400">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="delete-order-modal-title" className="text-base font-bold text-foreground font-mono tracking-tight">
                    Eliminar Orden de Trabajo
                  </h3>
                  <span className="text-xs text-foreground-muted font-mono">
                    {order.codigo_orden} {order.codigo_recepcion ? `• Rec: ${order.codigo_recepcion}` : ""}
                  </span>
                </div>
              </div>
              <button
                onClick={() => {
                  if (!isDeletingOrder) {
                    setDeleteModalOpen(false);
                    setDeleteError(null);
                  }
                }}
                disabled={isDeletingOrder}
                className="p-1.5 text-foreground-muted hover:text-foreground hover:bg-hover rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
                title="Cerrar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 space-y-4 overflow-y-auto custom-scrollbar text-xs font-mono">
              {/* Warning Banner */}
              <div className="p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-500 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-foreground-secondary leading-relaxed font-sans text-xs">
                  <p className="font-bold text-rose-600 dark:text-rose-300 font-mono text-xs">¡Acción Irreversible!</p>
                  <p className="text-[11px] text-foreground-secondary">
                    Se eliminará permanentemente la orden de trabajo, la recepción asociada, los servicios, repuestos, mano de obra y facturación dependiente.
                  </p>
                </div>
              </div>

              {/* Error Display */}
              {deleteError && (
                <div className="p-3 bg-rose-500/15 border border-rose-500/40 rounded-xl flex items-center gap-2 text-rose-500 dark:text-rose-300 font-sans text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 dark:text-rose-400" />
                  <span>{deleteError}</span>
                </div>
              )}

              {/* Reason Form */}
              <div className="space-y-2">
                <label htmlFor="motivo_eliminacion" className="block text-foreground-secondary font-bold uppercase tracking-wider text-[11px]">
                  Motivo de Eliminación <span className="text-rose-500">*</span>
                </label>
                <textarea
                  id="motivo_eliminacion"
                  rows={3}
                  value={deleteReason}
                  onChange={(e) => {
                    setDeleteReason(e.target.value);
                    if (deleteError) setDeleteError(null);
                  }}
                  disabled={isDeletingOrder}
                  placeholder="Ej: Orden creada por error, Registro duplicado, Prueba interna, Cliente canceló proceso..."
                  className="w-full bg-input border border-border focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-1 focus:ring-rose-500/50 resize-none text-xs transition-colors font-sans"
                />
                <div className="flex justify-between items-center text-[10px] text-foreground-muted">
                  <span>Mínimo 5 caracteres</span>
                  <span>{deleteReason.trim().length} / 1000</span>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-border bg-surface-subtle flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setDeleteModalOpen(false);
                  setDeleteError(null);
                }}
                disabled={isDeletingOrder}
                className="px-4 py-2 bg-surface-subtle border border-border text-foreground-secondary hover:text-foreground hover:bg-hover rounded-xl font-mono text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-40 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleDeleteOrder}
                disabled={isDeletingOrder || deleteReason.trim().length < 5}
                className="flex items-center gap-2 px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-mono text-xs font-bold uppercase tracking-wider shadow-lg shadow-rose-600/30 transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {isDeletingOrder ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Eliminando...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Eliminar Orden</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Registrar Pago Reutilizado */}
      <RegisterPaymentModal
        isOpen={paymentModalOpen}
        onClose={handleClosePaymentModal}
        factura={invoiceForPayment}
        onPaymentSuccess={handlePaymentSuccess}
      />

      {/* Modal Mostrar Código QR Seguimiento */}
      {showQrModal && trackingData && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl max-w-sm w-full p-6 text-center space-y-5 shadow-2xl relative">
            <button
              onClick={() => setShowQrModal(false)}
              className="absolute top-4 right-4 text-foreground-muted hover:text-foreground p-1 rounded-lg bg-surface-subtle border border-border transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div>
              <span className="font-mono text-[10px] font-bold text-primary uppercase tracking-widest">
                RIDE LAB • PORTAL PÚBLICO
              </span>
              <h3 className="text-lg font-bold text-foreground mt-1">
                Seguimiento de Orden
              </h3>
              <p className="text-xs text-foreground-muted font-mono mt-0.5">
                {order?.codigo_orden}
              </p>
            </div>

            <div className="p-4 bg-white rounded-2xl mx-auto inline-block shadow-lg border-4 border-border">
              {trackingData.qrDataUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={trackingData.qrDataUrl}
                  alt={`QR Seguimiento ${order?.codigo_orden}`}
                  className="w-56 h-56 mx-auto object-contain"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center text-foreground-muted font-mono text-xs">
                  Generando código QR...
                </div>
              )}
            </div>

            <div className="space-y-3">
              <p className="text-xs text-foreground-secondary font-sans">
                Escanea este código con cualquier teléfono móvil para ver el estado de la reparación en vivo.
              </p>
              <div className="flex items-center gap-2 pt-1 font-mono">
                <button
                  type="button"
                  onClick={handleCopyTrackingLink}
                  className="flex-1 py-2 px-3 rounded-lg bg-surface-subtle border border-border text-xs text-foreground hover:border-primary/40 transition-colors flex items-center justify-center gap-1.5"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-primary" />}
                  <span>{copiedLink ? "Copiado" : "Copiar Enlace"}</span>
                </button>
                <a
                  href={trackingData.publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2 px-3 rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover text-xs font-bold transition-all flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable Document Section (Visible ONLY on print) */}
      <div id="printable-work-order" className="hidden print:block p-8 bg-white text-slate-900 font-sans text-xs max-w-4xl mx-auto leading-relaxed">
        {/* Institutional Header */}
        <div className="flex justify-between items-start border-b-2 border-slate-900 pb-4 mb-6">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900 font-mono">RIDE LAB</h1>
            <p className="text-[11px] text-slate-600 font-medium mt-0.5">Tienda y Taller de Bicicletas | C/ Principal #45, Santiago, R.D.</p>
            <p className="text-[11px] text-slate-600">RNC: 1-32-45678-9 • Tel: +1 (809) 555-0192 • info@ridelab.com</p>
          </div>
          <div className="text-right">
            <div className="text-xl font-bold font-mono text-slate-900">ORDEN DE TRABAJO</div>
            <div className="text-lg font-bold font-mono text-emerald-800">{order.codigo_orden}</div>
            <div className="text-[11px] text-slate-600 font-mono mt-1">
              Fecha Emisión: {order.fecha_ingreso ? new Date(order.fecha_ingreso).toLocaleDateString("es-DO") : "N/A"}
            </div>
            <div className="flex justify-end gap-1.5 mt-1 text-[10px] font-mono">
              <span className="px-2 py-0.5 border border-slate-400 font-bold uppercase">{order.estado_nombre}</span>
              <span className="px-2 py-0.5 border border-slate-400 font-bold uppercase">{order.prioridad_nombre}</span>
            </div>
          </div>
        </div>

        {/* Client & Bike Grid */}
        <div className="grid grid-cols-2 gap-6 mb-6">
          <div className="border border-slate-300 p-4 rounded-lg">
            <h2 className="font-bold font-mono text-slate-900 border-b border-slate-200 pb-1.5 mb-2 uppercase tracking-wider text-[11px]">DATOS DEL CLIENTE</h2>
            <div className="space-y-1">
              <p><strong className="text-slate-700">Nombre:</strong> {order.cliente_nombre}</p>
              <p><strong className="text-slate-700">Teléfono:</strong> {order.cliente_telefono || "N/A"}</p>
              <p><strong className="text-slate-700">Correo:</strong> {order.cliente_correo || "N/A"}</p>
            </div>
          </div>

          <div className="border border-slate-300 p-4 rounded-lg">
            <h2 className="font-bold font-mono text-slate-900 border-b border-slate-200 pb-1.5 mb-2 uppercase tracking-wider text-[11px]">DATOS DEL EQUIPO (BICICLETA)</h2>
            <div className="space-y-1">
              <p><strong className="text-slate-700">Marca / Modelo:</strong> {order.bicicleta_marca} {order.bicicleta_modelo}</p>
              <p><strong className="text-slate-700">Año / Tipo / Color:</strong> {order.bicicleta_ano || "N/A"} • {order.tipo_bicicleta || "MTB"} • {order.bicicleta_color || "N/A"}</p>
              <p><strong className="text-slate-700">Número de Serie:</strong> <span className="font-mono">{order.bicicleta_serie || "N/A"}</span></p>
            </div>
          </div>
        </div>

        {/* Technical inspection info */}
        <div className="border border-slate-300 p-4 rounded-lg mb-6 space-y-2">
          <h2 className="font-bold font-mono text-slate-900 border-b border-slate-200 pb-1.5 mb-2 uppercase tracking-wider text-[11px]">DATOS DE RECEPCIÓN Y REVISIÓN TÉCNICA</h2>
          <p><strong className="text-slate-700">Recepción Asignada:</strong> {order.codigo_recepcion || "N/A"} • <strong className="text-slate-700">Mecánicos Asignados:</strong> {order.mecanicos && order.mecanicos.length > 0 ? order.mecanicos.map((m) => m.nombre).join(", ") : "Sin mecánicos asignados"}</p>
          <p><strong className="text-slate-700">Observaciones Técnicas:</strong> {order.diagnostico_inicial || order.motivo_ingreso || "Sin observaciones técnicas registradas."}</p>
        </div>

        {/* Services Table */}
        <div className="mb-6">
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-bold font-mono text-slate-900 uppercase tracking-wider text-[11px]">1. SERVICIOS</h2>
            <span className="text-xs font-mono font-bold text-slate-700">Subtotal servicios: RD$ {subtotalServicios.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
          </div>
          <table className="w-full text-left border-collapse border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-mono text-[11px] uppercase">
                <th className="p-2 border-r border-slate-300">Servicio</th>
                <th className="p-2 border-r border-slate-300">Mecánico Responsable</th>
                <th className="p-2 border-r border-slate-300 text-center">Estado</th>
                <th className="p-2 text-right">Subtotal (RD$)</th>
              </tr>
            </thead>
            <tbody>
              {servicesList.length === 0 ? (
                <tr><td colSpan={4} className="p-3 text-center text-slate-500 font-mono text-xs">No hay servicios registrados en esta orden.</td></tr>
              ) : (
                servicesList.map((svc, idx) => (
                  <tr key={idx} className="border-b border-slate-200">
                    <td className="p-2 border-r border-slate-200 font-medium">{svc.descripcion}</td>
                    <td className="p-2 border-r border-slate-200">{svc.mecanico_nombre || "Sin asignar"}</td>
                    <td className="p-2 border-r border-slate-200 text-center uppercase text-[10px]">{svc.estado_nombre || "Pendiente"}</td>
                    <td className="p-2 text-right font-mono font-bold">RD$ {Number(svc.subtotal || 0).toLocaleString("es-DO", { minimumFractionDigits: 2 })}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Labor Table */}
        <div className="mb-6">
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-bold font-mono text-slate-900 uppercase tracking-wider text-[11px]">2. MANO DE OBRA</h2>
            <span className="text-xs font-mono font-bold text-slate-700">Subtotal mano de obra: RD$ {subtotalManoObra.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
          </div>
          <table className="w-full text-left border-collapse border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-mono text-[11px] uppercase">
                <th className="p-2 border-r border-slate-300">Detalle de Mano de Obra</th>
                <th className="p-2 border-r border-slate-300 text-right">Horas Reales</th>
                <th className="p-2 border-r border-slate-300 text-right">Costo / Hora (RD$)</th>
                <th className="p-2 text-right">Subtotal (RD$)</th>
              </tr>
            </thead>
            <tbody>
              {laborList.length === 0 ? (
                <tr><td colSpan={4} className="p-3 text-center text-slate-500 font-mono text-xs">No hay mano de obra registrada en esta orden.</td></tr>
              ) : (
                laborList.map((m, idx) => (
                  <tr key={idx} className="border-b border-slate-200">
                    <td className="p-2 border-r border-slate-200 font-medium">{m.detalle_mano_obra}</td>
                    <td className="p-2 border-r border-slate-200 text-right font-mono">{m.horas_reales} hr(s)</td>
                    <td className="p-2 border-r border-slate-200 text-right font-mono">RD$ {Number(m.costo_hora || 0).toLocaleString("es-DO", { minimumFractionDigits: 2 })}</td>
                    <td className="p-2 text-right font-mono font-bold">RD$ {Number(m.subtotal || 0).toLocaleString("es-DO", { minimumFractionDigits: 2 })}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Products Table */}
        <div className="mb-6">
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-bold font-mono text-slate-900 uppercase tracking-wider text-[11px]">3. PRODUCTOS / REPUESTOS</h2>
            <span className="text-xs font-mono font-bold text-slate-700">Subtotal productos: RD$ {subtotalProductos.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
          </div>
          <table className="w-full text-left border-collapse border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-mono text-[11px] uppercase">
                <th className="p-2 border-r border-slate-300">Producto / Repuesto</th>
                <th className="p-2 border-r border-slate-300 text-right">Cant.</th>
                <th className="p-2 border-r border-slate-300 text-right">Precio Unit. (RD$)</th>
                <th className="p-2 text-right">Subtotal (RD$)</th>
              </tr>
            </thead>
            <tbody>
              {productsList.length === 0 ? (
                <tr><td colSpan={4} className="p-3 text-center text-slate-500 font-mono text-xs">No hay repuestos registrados en esta orden.</td></tr>
              ) : (
                productsList.map((item, idx) => (
                  <tr key={idx} className="border-b border-slate-200">
                    <td className="p-2 border-r border-slate-200 font-medium">{item.producto_nombre}</td>
                    <td className="p-2 border-r border-slate-200 text-right font-mono">{item.cantidad}</td>
                    <td className="p-2 border-r border-slate-200 text-right font-mono">RD$ {Number(item.precio_unitario || 0).toLocaleString("es-DO", { minimumFractionDigits: 2 })}</td>
                    <td className="p-2 text-right font-mono font-bold">RD$ {Number(item.subtotal || 0).toLocaleString("es-DO", { minimumFractionDigits: 2 })}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Financial Summary */}
        <div className="flex justify-end mb-8">
          <div className="w-80 border border-slate-300 p-4 rounded-lg bg-slate-50 space-y-2 font-mono text-xs">
            <h3 className="font-bold text-slate-900 border-b border-slate-200 pb-1 uppercase tracking-wider text-[11px]">RESUMEN FINANCIERO</h3>
            <div className="flex justify-between text-slate-600">
              <span>Subtotal Servicios:</span>
              <span>RD$ {subtotalServicios.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Subtotal Mano de Obra:</span>
              <span>RD$ {subtotalManoObra.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Subtotal Repuestos:</span>
              <span>RD$ {subtotalProductos.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between text-slate-800 font-semibold border-t border-slate-200 pt-1.5">
              <span>Subtotal Bruto:</span>
              <span>RD$ {subtotalBruto.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Descuentos:</span>
              <span>RD$ {totalDescuentos.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Impuestos:</span>
              <span>RD$ {impuesto.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
            </div>

            <div className="flex justify-between text-slate-900 font-black border-t-2 border-slate-400 pt-2 text-sm">
              <span>TOTAL GENERAL:</span>
              <span>RD$ {totalEstimado.toLocaleString("es-DO", { minimumFractionDigits: 2 })}</span>
            </div>
          </div>
        </div>

        {/* Signatures */}
        <div className="grid grid-cols-3 gap-8 pt-8 border-t border-slate-300 text-center font-mono text-[10px]">
          <div>
            <div className="border-b border-slate-400 mb-2 h-12"></div>
            <p className="font-bold text-slate-800">Firma del Cliente</p>
            <p className="text-slate-500">{order.cliente_nombre}</p>
          </div>
          <div>
            <div className="border-b border-slate-400 mb-2 h-12"></div>
            <p className="font-bold text-slate-800">Firma del Técnico</p>
            <p className="text-slate-500">{order.mecanico_nombre || "Mecánico Taller"}</p>
          </div>
          <div>
            <div className="border-b border-slate-400 mb-2 h-12"></div>
            <p className="font-bold text-slate-800">Responsable de Taller</p>
            <p className="text-slate-500">Biker&apos;s Fort Core</p>
          </div>
        </div>
      </div>
    </div>
  );
}
