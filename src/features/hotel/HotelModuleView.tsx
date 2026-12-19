import React, { useCallback, useEffect, useState } from 'react';
import {
  BedDouble,
  CheckCircle2,
  DoorOpen,
  LogIn,
  LogOut,
  Plus,
  ReceiptText,
  X,
} from 'lucide-react';
import type {
  HotelFolioChargeRecord,
  HotelReservationRecord,
  HotelRoomRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import {
  formatMinorUnits,
  fromMinorUnits,
  getCurrencyByCode,
  toMinorUnits,
} from '../../utils/currency';

interface HotelModuleViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
}

function safeToMinor(raw: string, decimals: 0 | 2 | 3): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  try {
    return Math.max(0, toMinorUnits(trimmed, decimals));
  } catch {
    return 0;
  }
}

export const HotelModuleView: React.FC<HotelModuleViewProps> = ({
  activeBusiness,
  currencyCode,
}) => {
  const decimals = getCurrencyByCode(currencyCode).decimalPlaces;
  const canCreate = activeBusiness.permissions.includes('create_records');
  const canEdit = activeBusiness.permissions.includes('edit_records');

  const [rooms, setRooms] = useState<HotelRoomRecord[]>([]);
  const [reservations, setReservations] = useState<HotelReservationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [branchId, setBranchId] = useState(
    activeBusiness.branchId ?? activeBusiness.branches[0]?.id ?? ''
  );
  const [roomNumber, setRoomNumber] = useState('');
  const [roomType, setRoomType] = useState('Standard');
  const [floorLabel, setFloorLabel] = useState('1st Floor');
  const [nightlyRateMajor, setNightlyRateMajor] = useState('');

  const [resRoomId, setResRoomId] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestIdNumber, setGuestIdNumber] = useState('');
  const [checkInDate, setCheckInDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [checkOutDate, setCheckOutDate] = useState(() => {
    const d = new Date(Date.now() + 86_400_000);
    return d.toISOString().slice(0, 10);
  });

  const [folioTargetId, setFolioTargetId] = useState<string | null>(null);
  const [chargeDesc, setChargeDesc] = useState('');
  const [chargeType, setChargeType] = useState<HotelFolioChargeRecord['chargeType']>('service');
  const [chargeAmountMajor, setChargeAmountMajor] = useState('');
  const [settleAmountMajor, setSettleAmountMajor] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    try {
      const data = await apiClient.getHotelOverview(activeBusiness.businessId);
      setRooms(data.rooms);
      setReservations(data.reservations);
      if (!resRoomId && data.rooms.length > 0) {
        setResRoomId(data.rooms[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load hotel rooms and bookings.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId, resRoomId]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const activeFolio = reservations.find((r) => r.id === folioTargetId) ?? null;

  const handleCreateRoom = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!branchId || !roomNumber.trim()) return;
    setError('');
    setNotice('');
    try {
      await apiClient.createHotelRoom(activeBusiness.businessId, {
        branchId,
        roomNumber: roomNumber.trim(),
        roomType: roomType.trim() || 'Standard',
        floorLabel: floorLabel.trim() || '1st Floor',
        nightlyRateMinor: safeToMinor(nightlyRateMajor, decimals),
      });
      setRoomNumber('');
      setNightlyRateMajor('');
      setNotice('Hotel room registered.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add hotel room.');
    }
  };

  const handleCreateReservation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resRoomId || guestName.trim().length < 2) return;
    setError('');
    setNotice('');
    try {
      const selectedRoom = rooms.find((r) => r.id === resRoomId);
      await apiClient.createHotelReservation(activeBusiness.businessId, {
        branchId: selectedRoom?.branchId ?? branchId,
        roomId: resRoomId,
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        guestIdNumber: guestIdNumber.trim(),
        checkInDate,
        checkOutDate,
      });
      setGuestName('');
      setGuestPhone('');
      setGuestIdNumber('');
      setNotice('Room reservation created.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to book room.');
    }
  };

  const handleCheckIn = async (resv: HotelReservationRecord) => {
    setError('');
    setNotice('');
    try {
      const out = await apiClient.checkInHotelReservation(activeBusiness.businessId, resv.id);
      setNotice(
        `${resv.guestName} checked into Room ${resv.roomNumber} (${out.nights} night(s) billed to folio).`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check in guest.');
    }
  };

  const handleAddCharge = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeFolio) return;
    const amountMinor = safeToMinor(chargeAmountMajor, decimals);
    if (!chargeDesc.trim() || amountMinor <= 0) {
      setError('Enter charge description and positive amount.');
      return;
    }
    setError('');
    try {
      await apiClient.addHotelFolioCharge(activeBusiness.businessId, activeFolio.id, {
        description: chargeDesc.trim(),
        chargeType,
        amountMinor,
      });
      setChargeDesc('');
      setChargeAmountMajor('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post folio charge.');
    }
  };

  const handleCheckOut = async () => {
    if (!activeFolio) return;
    setError('');
    setNotice('');
    try {
      await apiClient.checkOutHotelReservation(
        activeBusiness.businessId,
        activeFolio.id,
        safeToMinor(settleAmountMajor || '0', decimals)
      );
      setFolioTargetId(null);
      setNotice(`${activeFolio.guestName} checked out and Room ${activeFolio.roomNumber} released.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete check-out.');
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Hospitality Vertical · Hotel &amp; Lodging
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Hotel Rooms, Guest Check-In &amp; Folio Billing
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage room availability, guest reservations, check-in accommodation charges, incidental room folios, and check-out settlement.
          </p>
        </div>

        <select
          aria-label="Select hotel branch"
          value={branchId}
          onChange={(e) => setBranchId(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          {activeBusiness.branches.map((b) => (
            <option key={b.id} value={b.id}>
              Branch: {b.branchName}
            </option>
          ))}
        </select>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">

        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <BedDouble className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Rooms ({rooms.length})
            </h3>
          </div>

          {canEdit && (
            <form onSubmit={handleCreateRoom} className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                aria-label="Room number"
                value={roomNumber}
                onChange={(e) => setRoomNumber(e.target.value)}
                placeholder="Room number"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="text"
                aria-label="Room type"
                value={roomType}
                onChange={(e) => setRoomType(e.target.value)}
                placeholder="Deluxe / Suite"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="text"
                aria-label="Floor label"
                value={floorLabel}
                onChange={(e) => setFloorLabel(e.target.value)}
                placeholder="1st Floor"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                required
                aria-label="Nightly rate"
                value={nightlyRateMajor}
                onChange={(e) => setNightlyRateMajor(e.target.value)}
                placeholder={`Rate (${currencyCode})`}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Room</span>
              </button>
            </form>
          )}

          {loading ? (
            <p className="py-6 text-xs text-slate-500">Loading rooms...</p>
          ) : rooms.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No hotel rooms registered yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {rooms.map((room) => (
                <div
                  key={room.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold">Room {room.roomNumber}</span>
                    <span
                      className={`font-mono text-[10px] font-semibold uppercase ${
                        room.status === 'available'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : room.status === 'occupied'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {room.status}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {room.roomType} · {room.floorLabel}
                  </div>
                  <div className="mt-2 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {formatMinorUnits(room.nightlyRateMinor, currencyCode)} / night
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          {canCreate && (
            <form
              onSubmit={handleCreateReservation}
              className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <DoorOpen className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <h3 className="font-display">Book Guest Reservation</h3>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <select
                  aria-label="Reservation room"
                  value={resRoomId}
                  onChange={(e) => setResRoomId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Select Room *</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      Room {r.roomNumber} ({r.roomType})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  aria-label="Guest full name"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Guest full name *"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="tel"
                  aria-label="Guest phone"
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  placeholder="Phone"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input
                  type="text"
                  aria-label="Guest ID or passport"
                  value={guestIdNumber}
                  onChange={(e) => setGuestIdNumber(e.target.value)}
                  placeholder="ID / Passport #"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="date"
                  aria-label="Check-in date"
                  value={checkInDate}
                  onChange={(e) => setCheckInDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="date"
                  aria-label="Check-out date"
                  value={checkOutDate}
                  onChange={(e) => setCheckOutDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={!resRoomId}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  Book Room
                </button>
              </div>
            </form>
          )}

          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Active &amp; Upcoming Guest Stays ({reservations.length})
            </h3>
            {reservations.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">
                No hotel reservations recorded yet.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 pr-3 font-medium">Guest &amp; Room</th>
                      <th className="px-3 py-2 font-medium">Stay Dates</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 text-right font-medium">Balance Due</th>
                      <th className="py-2 pl-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {reservations.map((resv) => (
                      <tr key={resv.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {resv.guestName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Room {resv.roomNumber} ({resv.roomType})
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          {resv.checkInDate} → {resv.checkOutDate}
                        </td>
                        <td className="px-3 py-2.5 capitalize font-medium">{resv.status.replace('_', ' ')}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatMinorUnits(resv.balanceDueMinor, currencyCode)}
                        </td>
                        <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex gap-1.5">
                            {resv.status === 'reserved' && canCreate && (
                              <button
                                type="button"
                                onClick={() => void handleCheckIn(resv)}
                                className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                <LogIn className="h-3 w-3" aria-hidden="true" />
                                <span>Check In</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setFolioTargetId(resv.id);
                                setSettleAmountMajor(
                                  resv.balanceDueMinor > 0
                                    ? fromMinorUnits(resv.balanceDueMinor, decimals)
                                    : '0'
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                            >
                              <ReceiptText className="h-3 w-3" aria-hidden="true" />
                              <span>Folio</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>

      {activeFolio && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="folio-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3
                  id="folio-modal-title"
                  className="font-display text-base font-bold text-slate-900 dark:text-slate-50"
                >
                  Guest Folio — {activeFolio.guestName} (Room {activeFolio.roomNumber})
                </h3>
                <p className="text-xs text-slate-500">
                  {activeFolio.checkInDate} → {activeFolio.checkOutDate} · Status:{' '}
                  <span className="capitalize">{activeFolio.status.replace('_', ' ')}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFolioTargetId(null)}
                aria-label="Close folio modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-slate-500">Total Charges</div>
                <div className="mt-1 font-mono text-sm font-bold tabular-nums">
                  {formatMinorUnits(activeFolio.totalChargesMinor, currencyCode)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-slate-500">Payments</div>
                <div className="mt-1 font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatMinorUnits(activeFolio.totalPaymentsMinor, currencyCode)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-slate-500">Balance Due</div>
                <div className="mt-1 font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                  {formatMinorUnits(activeFolio.balanceDueMinor, currencyCode)}
                </div>
              </div>
            </div>

            {(activeFolio.status === 'reserved' || activeFolio.status === 'checked_in') &&
              canCreate && (
                <form
                  onSubmit={handleAddCharge}
                  className="mt-4 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <select
                    aria-label="Folio entry type"
                    value={chargeType}
                    onChange={(e) =>
                      setChargeType(e.target.value as HotelFolioChargeRecord['chargeType'])
                    }
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="restaurant">Restaurant</option>
                    <option value="minibar">Minibar</option>
                    <option value="service">Room Service / Laundry</option>
                    <option value="room_night">Extra Room Night</option>
                    <option value="payment">Advance Payment</option>
                  </select>
                  <input
                    type="text"
                    required
                    aria-label="Charge description"
                    value={chargeDesc}
                    onChange={(e) => setChargeDesc(e.target.value)}
                    placeholder="Description"
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    aria-label="Charge amount"
                    value={chargeAmountMajor}
                    onChange={(e) => setChargeAmountMajor(e.target.value)}
                    placeholder={currencyCode}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <button
                    type="submit"
                    className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
                  >
                    Post Entry
                  </button>
                </form>
              )}

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                    <th className="py-2 pr-3 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium">Description</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="py-2 pl-3 text-right font-medium">Posted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeFolio.charges.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 font-mono text-[11px] capitalize">
                        {c.chargeType.replace('_', ' ')}
                      </td>
                      <td className="px-3 py-2">{c.description}</td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums font-medium ${
                          c.chargeType === 'payment'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : ''
                        }`}
                      >
                        {c.chargeType === 'payment' ? '-' : ''}
                        {formatMinorUnits(c.amountMinor, currencyCode)}
                      </td>
                      <td className="py-2 pl-3 text-right font-mono text-[11px] text-slate-500">
                        {new Date(c.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {activeFolio.status === 'checked_in' && canCreate && (
              <div className="mt-5 flex flex-col items-end justify-between gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center dark:border-slate-800">
                <div className="flex items-center gap-2 text-xs">
                  <label htmlFor="checkout-settle" className="font-medium">
                    Settlement Payment ({currencyCode}):
                  </label>
                  <input
                    id="checkout-settle"
                    type="number"
                    min="0"
                    step="0.01"
                    value={settleAmountMajor}
                    onChange={(e) => setSettleAmountMajor(e.target.value)}
                    className="w-32 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleCheckOut()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Settle &amp; Check Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
